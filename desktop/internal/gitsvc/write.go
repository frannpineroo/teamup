package gitsvc

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"fmt"
	"os/exec"
	"slices"
	"sort"
	"strings"
	"time"
)

// Writes and the reads that need git's own view (upstreams, remote branches) run the
// system git, like Clone: it honours the user's credentials, hooks, signing and identity,
// and it never prompts. go-git keeps serving the other reads.

const (
	localTimeout   = 10 * time.Second
	switchTimeout  = 30 * time.Second
	networkTimeout = 2 * time.Minute
)

var (
	ErrDiverged         = errors.New("gitsvc: the branch and its upstream have diverged")
	ErrPushRejected     = errors.New("gitsvc: the remote rejected the push")
	ErrNothingToCommit  = errors.New("gitsvc: nothing to commit")
	ErrInvalidMessage   = errors.New("gitsvc: empty commit message")
	ErrInvalidBranch    = errors.New("gitsvc: invalid branch name")
	ErrNoUpstreamTarget = errors.New("gitsvc: nowhere to pull from or push to")
)

// GitError is a failed git command. Message is git's own last line; Kind is one of the
// sentinels above when the failure is one the UI explains, nil otherwise.
type GitError struct {
	Op      string
	Message string
	Kind    error
}

func (e *GitError) Error() string { return "gitsvc: git " + e.Op + " failed: " + e.Message }
func (e *GitError) Unwrap() error { return e.Kind }

type SyncState struct {
	Upstream  string `json:"upstream"`
	Ahead     int    `json:"ahead"`
	Behind    int    `json:"behind"`
	Detached  bool   `json:"detached"`
	HasRemote bool   `json:"hasRemote"`
}

type BranchRef struct {
	Name    string `json:"name"`
	Remote  bool   `json:"remote"`
	Current bool   `json:"current"`
}

// RecentBranch is a branch with its last commit, for the Desk sidebar.
type RecentBranch struct {
	Name        string `json:"name"`
	Remote      bool   `json:"remote"`
	Current     bool   `json:"current"`
	Author      string `json:"author"`
	CommittedAt string `json:"committedAt"`
}

// run executes git -C root args... without prompts. A cancelled or timed-out context
// comes back as the context error.
func (s *Service) run(ctx context.Context, timeout time.Duration, args ...string) (string, string, error) {
	gitBin, path, err := findGit(ctx)
	if err != nil {
		return "", "", err
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, gitBin, append([]string{"-C", s.root}, args...)...)
	cmd.Env = gitEnv(ctx, gitBin, path, s.root)
	var stdout, stderr bytes.Buffer
	cmd.Stdout, cmd.Stderr = &stdout, &stderr
	err = cmd.Run()
	if err != nil && ctx.Err() != nil {
		return stdout.String(), stderr.String(), ctx.Err()
	}
	return stdout.String(), stderr.String(), err
}

// gitFailure turns a failed run into an error for the bridge. Context and git-missing
// errors pass through; anything else becomes a GitError carrying git's last line.
func gitFailure(op, stdout, stderr string, err error, kind error) error {
	var ee *exec.ExitError
	if !errors.As(err, &ee) {
		return err
	}
	out := strings.TrimSpace(stderr)
	if out == "" {
		out = strings.TrimSpace(stdout)
	}
	return &GitError{Op: op, Message: gitMessage(out, err), Kind: kind}
}

// gitMessage picks the line that explains a failure: git's first "error:" or "fatal:"
// line, else its last line that is not a hint.
func gitMessage(out string, runErr error) string {
	lines := strings.Split(out, "\n")
	for _, l := range lines {
		l = strings.TrimSpace(l)
		for _, prefix := range []string{"error: ", "fatal: "} {
			if strings.HasPrefix(l, prefix) {
				return strings.TrimPrefix(l, prefix)
			}
		}
	}
	for i := len(lines) - 1; i >= 0; i-- {
		if l := strings.TrimSpace(lines[i]); l != "" && !strings.HasPrefix(l, "hint:") {
			return l
		}
	}
	return runErr.Error()
}

// Sync reports the checked-out branch's upstream and how far it is ahead and behind.
func (s *Service) Sync(ctx context.Context) (SyncState, error) {
	var st SyncState
	remotes, stderr, err := s.run(ctx, localTimeout, "remote")
	if err != nil {
		return st, gitFailure("remote", remotes, stderr, err, nil)
	}
	st.HasRemote = hasLine(remotes, "origin")
	if _, _, err := s.run(ctx, localTimeout, "symbolic-ref", "-q", "HEAD"); err != nil {
		var ee *exec.ExitError
		if errors.As(err, &ee) {
			st.Detached = true
			return st, nil
		}
		return st, err
	}
	up, _, err := s.run(ctx, localTimeout, "rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}")
	if err != nil {
		var ee *exec.ExitError
		if errors.As(err, &ee) {
			return st, nil // no upstream, or no commits yet
		}
		return st, err
	}
	st.Upstream = strings.TrimSpace(up)
	counts, stderr, err := s.run(ctx, localTimeout, "rev-list", "--left-right", "--count", "HEAD...@{u}")
	if err != nil {
		return st, gitFailure("rev-list", counts, stderr, err, nil)
	}
	if _, err := fmt.Sscan(counts, &st.Ahead, &st.Behind); err != nil {
		return st, fmt.Errorf("gitsvc: parse rev-list %q: %w", counts, err)
	}
	return st, nil
}

// AllBranches lists local branches and origin's branches that have no local branch of the
// same name. The current branch comes first, then locals, then remotes, each by name.
func (s *Service) AllBranches(ctx context.Context) ([]BranchRef, error) {
	out, stderr, err := s.run(ctx, localTimeout, "for-each-ref", "--format=%(refname)%09%(HEAD)", "refs/heads", "refs/remotes/origin")
	if err != nil {
		return nil, gitFailure("for-each-ref", out, stderr, err, nil)
	}
	var local, remote []BranchRef
	locals := map[string]bool{}
	sc := bufio.NewScanner(strings.NewReader(out))
	for sc.Scan() {
		ref, head, _ := strings.Cut(sc.Text(), "\t")
		switch {
		case strings.HasPrefix(ref, "refs/heads/"):
			name := strings.TrimPrefix(ref, "refs/heads/")
			locals[name] = true
			local = append(local, BranchRef{Name: name, Current: head == "*"})
		case strings.HasPrefix(ref, "refs/remotes/origin/"):
			name := strings.TrimPrefix(ref, "refs/remotes/")
			if name == "origin/HEAD" {
				continue
			}
			remote = append(remote, BranchRef{Name: name, Remote: true})
		}
	}
	remote = slices.DeleteFunc(remote, func(b BranchRef) bool { return locals[strings.TrimPrefix(b.Name, "origin/")] })
	sort.SliceStable(local, func(i, j int) bool {
		if local[i].Current != local[j].Current {
			return local[i].Current
		}
		return local[i].Name < local[j].Name
	})
	sort.Slice(remote, func(i, j int) bool { return remote[i].Name < remote[j].Name })
	return append(local, remote...), nil
}

// RecentBranches lists up to limit branches, newest commit first: locals and origin's
// branches that have no local branch of the same name, like AllBranches.
func (s *Service) RecentBranches(ctx context.Context, limit int) ([]RecentBranch, error) {
	out, stderr, err := s.run(ctx, localTimeout, "for-each-ref", "--sort=-committerdate",
		"--format=%(refname)%09%(HEAD)%09%(authorname)%09%(committerdate:iso-strict)",
		"refs/heads", "refs/remotes/origin")
	if err != nil {
		return nil, gitFailure("for-each-ref", out, stderr, err, nil)
	}
	var all []RecentBranch
	locals := map[string]bool{}
	sc := bufio.NewScanner(strings.NewReader(out))
	for sc.Scan() {
		f := strings.SplitN(sc.Text(), "\t", 4)
		if len(f) < 4 {
			continue
		}
		b := RecentBranch{Author: f[2], CommittedAt: f[3]}
		switch {
		case strings.HasPrefix(f[0], "refs/heads/"):
			b.Name = strings.TrimPrefix(f[0], "refs/heads/")
			b.Current = f[1] == "*"
			locals[b.Name] = true
		case strings.HasPrefix(f[0], "refs/remotes/origin/"):
			b.Name = strings.TrimPrefix(f[0], "refs/remotes/")
			if b.Name == "origin/HEAD" {
				continue
			}
			b.Remote = true
		default:
			continue
		}
		all = append(all, b)
	}
	all = slices.DeleteFunc(all, func(b RecentBranch) bool {
		return b.Remote && locals[strings.TrimPrefix(b.Name, "origin/")]
	})
	if len(all) > limit {
		all = all[:limit]
	}
	return all, nil
}

// Fetch updates origin's branches and prunes the deleted ones.
func (s *Service) Fetch(ctx context.Context) error {
	s.wmu.Lock()
	defer s.wmu.Unlock()
	st, err := s.Sync(ctx)
	if err != nil {
		return err
	}
	if !st.HasRemote {
		return ErrNoUpstreamTarget
	}
	out, stderr, err := s.run(ctx, networkTimeout, "fetch", "--prune", "origin")
	if err != nil {
		return gitFailure("fetch", out, stderr, err, nil)
	}
	s.InvalidateCache()
	return nil
}

func hasLine(out, want string) bool {
	for _, l := range strings.Split(out, "\n") {
		if strings.TrimSpace(l) == want {
			return true
		}
	}
	return false
}

// Checkout switches to a local branch, or to origin/<x> by creating the local x that
// tracks it. Only names AllBranches would list are accepted.
func (s *Service) Checkout(ctx context.Context, name string) error {
	s.wmu.Lock()
	defer s.wmu.Unlock()
	branches, err := s.AllBranches(ctx)
	if err != nil {
		return err
	}
	var target *BranchRef
	for i := range branches {
		if branches[i].Name == name {
			target = &branches[i]
		}
	}
	if target == nil {
		return ErrInvalidBranch
	}
	args := []string{"switch", name}
	if target.Remote {
		args = []string{"switch", "--track", name}
	}
	out, stderr, err := s.run(ctx, switchTimeout, args...)
	if err != nil {
		return gitFailure("switch", out, stderr, err, nil)
	}
	s.InvalidateCache()
	return nil
}

// CreateBranch creates name from HEAD and switches to it. check-ref-format rejects names
// git would not accept, including ones that start with "-".
func (s *Service) CreateBranch(ctx context.Context, name string) error {
	s.wmu.Lock()
	defer s.wmu.Unlock()
	name = strings.TrimSpace(name)
	if name == "" || strings.HasPrefix(name, "-") {
		return ErrInvalidBranch
	}
	if _, _, err := s.run(ctx, localTimeout, "check-ref-format", "--branch", name); err != nil {
		var ee *exec.ExitError
		if errors.As(err, &ee) {
			return ErrInvalidBranch
		}
		return err
	}
	out, stderr, err := s.run(ctx, switchTimeout, "switch", "-c", name)
	if err != nil {
		return gitFailure("switch", out, stderr, err, nil)
	}
	s.InvalidateCache()
	return nil
}

// Pull fast-forwards to the upstream. When the branches have diverged it changes nothing
// and returns ErrDiverged, whatever pull.rebase says in the user's config.
func (s *Service) Pull(ctx context.Context) error {
	s.wmu.Lock()
	defer s.wmu.Unlock()
	st, err := s.Sync(ctx)
	if err != nil {
		return err
	}
	if !st.HasRemote || st.Detached || st.Upstream == "" {
		return ErrNoUpstreamTarget
	}
	out, stderr, err := s.run(ctx, networkTimeout, "-c", "pull.rebase=false", "pull", "--ff-only")
	if err != nil {
		var kind error
		msg := out + stderr
		if strings.Contains(msg, "Not possible to fast-forward") || strings.Contains(msg, "diverging branches") || strings.Contains(msg, "have diverged") {
			kind = ErrDiverged
		}
		return gitFailure("pull", out, stderr, err, kind)
	}
	s.InvalidateCache()
	return nil
}

// Push sends the branch to its upstream, or publishes it on origin with -u when it has
// none.
func (s *Service) Push(ctx context.Context) error {
	s.wmu.Lock()
	defer s.wmu.Unlock()
	st, err := s.Sync(ctx)
	if err != nil {
		return err
	}
	if !st.HasRemote || st.Detached {
		return ErrNoUpstreamTarget
	}
	args := []string{"push"}
	if st.Upstream == "" {
		branch, stderr, err := s.run(ctx, localTimeout, "symbolic-ref", "--short", "HEAD")
		if err != nil {
			return gitFailure("symbolic-ref", branch, stderr, err, nil)
		}
		args = []string{"push", "-u", "origin", strings.TrimSpace(branch)}
	}
	out, stderr, err := s.run(ctx, networkTimeout, args...)
	if err != nil {
		var kind error
		if strings.Contains(stderr, "[rejected]") || strings.Contains(stderr, "non-fast-forward") || strings.Contains(stderr, "fetch first") {
			kind = ErrPushRejected
		}
		return gitFailure("push", out, stderr, err, kind)
	}
	s.InvalidateCache()
	return nil
}

// Commit commits exactly paths, with message. Other changes, even ones already staged,
// stay out of the commit. The repository's hooks run as they would in a terminal.
func (s *Service) Commit(ctx context.Context, paths []string, message string) error {
	if strings.TrimSpace(message) == "" {
		return ErrInvalidMessage
	}
	if len(paths) == 0 {
		return ErrNothingToCommit
	}
	clean := make([]string, 0, len(paths))
	for _, p := range paths {
		_, c, err := s.resolve(p)
		if err != nil {
			return err
		}
		if c == "" {
			return fmt.Errorf("%w: %q is the repository root", ErrPathOutsideRepo, p)
		}
		clean = append(clean, c)
	}
	s.wmu.Lock()
	defer s.wmu.Unlock()
	// add first: commit --only needs new files to be known to git.
	// --literal-pathspecs: a path is a file name, never a glob or pathspec magic.
	addArgs := append([]string{"--literal-pathspecs", "add", "-A", "--"}, clean...)
	if out, stderr, err := s.run(ctx, networkTimeout, addArgs...); err != nil {
		return gitFailure("add", out, stderr, err, nil)
	}
	commitArgs := append([]string{"--literal-pathspecs", "commit", "-m", message, "--"}, clean...)
	out, stderr, err := s.run(ctx, networkTimeout, commitArgs...)
	s.InvalidateCache()
	if err != nil {
		var kind error
		if all := out + stderr; strings.Contains(all, "nothing to commit") || strings.Contains(all, "no changes added to commit") {
			kind = ErrNothingToCommit
		}
		return gitFailure("commit", out, stderr, err, kind)
	}
	return nil
}
