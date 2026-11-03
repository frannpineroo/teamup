package gitsvc

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
)

// Worktree is one entry of `git worktree list`. Branch is empty on a detached HEAD.
type Worktree struct {
	Path   string
	Branch string
	Head   string
	Main   bool
}

// WorktreeChanges is what someone should know before removing a worktree: files not committed,
// commits only its branch has, and ignored files like .env, which git removes without asking.
type WorktreeChanges struct {
	Uncommitted int `json:"uncommitted"`
	Unpushed    int `json:"unpushed"`
	Ignored     int `json:"ignored"`
}

// Worktrees lists the clone's worktrees, the main one first. A folder deleted by hand is left
// out, whether or not git has noticed yet.
func (s *Service) Worktrees(ctx context.Context) ([]Worktree, error) {
	out, stderr, err := s.run(ctx, localTimeout, "worktree", "list", "--porcelain")
	if err != nil {
		return nil, gitFailure("worktree list", out, stderr, err, nil)
	}
	var list []Worktree
	for _, block := range strings.Split(strings.TrimSpace(out), "\n\n") {
		w := Worktree{Main: len(list) == 0}
		for _, line := range strings.Split(block, "\n") {
			key, value, _ := strings.Cut(line, " ")
			switch key {
			case "worktree":
				w.Path = value
			case "HEAD":
				w.Head = value
			case "branch":
				w.Branch = strings.TrimPrefix(value, "refs/heads/")
			}
		}
		if w.Path == "" {
			continue
		}
		if _, err := os.Stat(w.Path); err != nil && !w.Main {
			continue
		}
		list = append(list, w)
	}
	return list, nil
}

// AddWorktree adds a worktree at path on branch. With an empty start the branch must exist;
// otherwise it is created from start, tracking it only when start is that same branch on
// origin: a task branch that tracks origin/main would push there. It never forces, so a
// branch checked out elsewhere is an error.
func (s *Service) AddWorktree(ctx context.Context, path, branch, start string) error {
	s.wmu.Lock()
	defer s.wmu.Unlock()
	branch = strings.TrimSpace(branch)
	if branch == "" || strings.HasPrefix(branch, "-") {
		return ErrInvalidBranch
	}
	if _, _, err := s.run(ctx, localTimeout, "check-ref-format", "--branch", branch); err != nil {
		var ee *exec.ExitError
		if errors.As(err, &ee) {
			return ErrInvalidBranch
		}
		return err
	}
	// A folder deleted by hand stays registered, and git would refuse the same path again.
	if out, stderr, err := s.run(ctx, localTimeout, "worktree", "prune"); err != nil {
		return gitFailure("worktree prune", out, stderr, err, nil)
	}
	args := []string{"worktree", "add", path, branch}
	if start != "" {
		track := "--no-track"
		if start == "origin/"+branch {
			track = "--track"
		}
		args = []string{"worktree", "add", track, "-b", branch, path, start}
	}
	out, stderr, err := s.run(ctx, switchTimeout, args...)
	if err != nil {
		return gitFailure("worktree add", out, stderr, err, nil)
	}
	return nil
}

// RemoveWorktree deletes the worktree's folder and leaves its branch alone. Without force git
// refuses a worktree with changes.
func (s *Service) RemoveWorktree(ctx context.Context, path string, force bool) error {
	s.wmu.Lock()
	defer s.wmu.Unlock()
	args := []string{"worktree", "remove", path}
	if force {
		args = []string{"worktree", "remove", "--force", path}
	}
	out, stderr, err := s.run(ctx, switchTimeout, args...)
	if err != nil {
		return gitFailure("worktree remove", out, stderr, err, nil)
	}
	return nil
}

func (s *Service) HasBranch(ctx context.Context, name string) bool {
	_, _, err := s.run(ctx, localTimeout, "rev-parse", "--verify", "--quiet", "refs/heads/"+name)
	return err == nil
}

func (s *Service) HasRemoteBranch(ctx context.Context, name string) bool {
	_, ok := s.remoteSha(ctx, name)
	return ok
}

// Changes counts what this worktree has that nothing else does. Call it on a Service opened at
// the worktree.
func (s *Service) Changes(ctx context.Context) (WorktreeChanges, error) {
	out, stderr, err := s.run(ctx, localTimeout, "status", "--porcelain", "--ignored")
	if err != nil {
		return WorktreeChanges{}, gitFailure("status", out, stderr, err, nil)
	}
	var changes WorktreeChanges
	for _, line := range strings.Split(out, "\n") {
		switch {
		case line == "":
		case strings.HasPrefix(line, "!! "):
			changes.Ignored++
		default:
			changes.Uncommitted++
		}
	}
	// Commits no other branch has and no remote has: with no origin, not all of history.
	args := []string{"rev-list", "--count", "HEAD", "--not", "--remotes"}
	if branch, _, err := s.run(ctx, localTimeout, "symbolic-ref", "--quiet", "HEAD"); err == nil {
		// For --branches, git wants the pattern without refs/heads/.
		args = append(args, "--exclude="+strings.TrimPrefix(strings.TrimSpace(branch), "refs/heads/"))
	}
	out, stderr, err = s.run(ctx, localTimeout, append(args, "--branches")...)
	if err != nil {
		return WorktreeChanges{}, gitFailure("rev-list", out, stderr, err, nil)
	}
	changes.Unpushed, err = strconv.Atoi(strings.TrimSpace(out))
	return changes, err
}

// linkedGitDir returns the private git folder of the linked worktree at root, read from its
// .git file; false when root's .git is a plain folder.
func linkedGitDir(root string) (string, bool) {
	body, err := os.ReadFile(filepath.Join(root, ".git"))
	if err != nil {
		return "", false
	}
	dir, ok := strings.CutPrefix(strings.TrimSpace(string(body)), "gitdir: ")
	if !ok {
		return "", false
	}
	if !filepath.IsAbs(dir) {
		dir = filepath.Join(root, dir)
	}
	return dir, true
}
