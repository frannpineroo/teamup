package gitsvc_test

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/frannpineroo/teamup/desktop/internal/gitsvc"
)

// isolateGit keeps the developer's git config (signing, hooks, pull.rebase) out of the
// tests and gives git an identity.
func isolateGit(t *testing.T) {
	t.Helper()
	needGit(t)
	cfg := filepath.Join(t.TempDir(), "gitconfig")
	body := "[user]\n\tname = test\n\temail = test@example.test\n[init]\n\tdefaultBranch = main\n[commit]\n\tgpgsign = false\n"
	if err := os.WriteFile(cfg, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Setenv("GIT_CONFIG_GLOBAL", cfg)
	t.Setenv("GIT_CONFIG_NOSYSTEM", "1")
}

func gitIn(t *testing.T, dir string, args ...string) string {
	t.Helper()
	out, err := exec.Command("git", append([]string{"-C", dir}, args...)...).CombinedOutput()
	if err != nil {
		t.Fatalf("git %v: %v\n%s", args, err, out)
	}
	return strings.TrimSpace(string(out))
}

// remoteAndClones makes a bare "origin" with one commit on main and two clones of it.
func remoteAndClones(t *testing.T) (origin, a, b string) {
	t.Helper()
	isolateGit(t)
	root := t.TempDir()
	origin = filepath.Join(root, "origin.git")
	gitIn(t, root, "init", "--bare", "-b", "main", origin)
	seed := filepath.Join(root, "seed")
	gitIn(t, root, "clone", origin, seed)
	write(t, seed, "README.md", "hi\n")
	gitIn(t, seed, "add", "-A")
	gitIn(t, seed, "commit", "-m", "initial")
	gitIn(t, seed, "push", "-u", "origin", "main")
	a, b = filepath.Join(root, "a"), filepath.Join(root, "b")
	gitIn(t, root, "clone", origin, a)
	gitIn(t, root, "clone", origin, b)
	return origin, resolved(t, a), resolved(t, b)
}

// commitIn writes a file and commits it with the system git.
func commitIn(t *testing.T, dir, name, body, msg string) {
	t.Helper()
	write(t, dir, name, body)
	gitIn(t, dir, "add", "-A")
	gitIn(t, dir, "commit", "-m", msg)
}

func TestSyncCountsAheadAndBehind(t *testing.T) {
	_, a, b := remoteAndClones(t)
	st, err := open(t, a).Sync(ctx)
	if err != nil || st != (gitsvc.SyncState{Upstream: "origin/main", HasRemote: true}) {
		t.Fatalf("clean = %+v, %v", st, err)
	}
	commitIn(t, a, "a.txt", "a\n", "a1")
	commitIn(t, a, "a2.txt", "a\n", "a2")
	commitIn(t, b, "b.txt", "b\n", "b1")
	gitIn(t, b, "push")
	gitIn(t, a, "fetch")
	st, err = open(t, a).Sync(ctx)
	if err != nil || st.Ahead != 2 || st.Behind != 1 {
		t.Fatalf("diverged = %+v, %v", st, err)
	}
}

func TestSyncWithoutUpstreamDetachedAndNoRemote(t *testing.T) {
	_, a, _ := remoteAndClones(t)
	gitIn(t, a, "switch", "-c", "feature")
	st, err := open(t, a).Sync(ctx)
	if err != nil || st != (gitsvc.SyncState{HasRemote: true}) {
		t.Fatalf("no upstream = %+v, %v", st, err)
	}
	gitIn(t, a, "switch", "--detach", "HEAD")
	st, err = open(t, a).Sync(ctx)
	if err != nil || !st.Detached || st.Upstream != "" {
		t.Fatalf("detached = %+v, %v", st, err)
	}

	isolateGit(t)
	local := newRepo(t, map[string]string{"x.txt": "x"})
	st, err = open(t, local).Sync(ctx)
	if err != nil || st.HasRemote || st.Upstream != "" {
		t.Fatalf("no remote = %+v, %v", st, err)
	}
}

func TestSyncOnARepoWithoutCommits(t *testing.T) {
	isolateGit(t)
	dir := t.TempDir()
	gitIn(t, dir, "init", "-b", "main")
	s, err := gitsvc.Open(ctx, dir, gitsvc.Options{})
	if err != nil {
		t.Fatal(err)
	}
	if st, err := s.Sync(ctx); err != nil || st.Upstream != "" || st.Detached {
		t.Fatalf("empty = %+v, %v", st, err)
	}
}

func TestAllBranchesListsLocalThenRemote(t *testing.T) {
	_, a, b := remoteAndClones(t)
	gitIn(t, b, "switch", "-c", "zeta")
	gitIn(t, b, "push", "-u", "origin", "zeta")
	gitIn(t, b, "switch", "-c", "alpha")
	gitIn(t, b, "push", "-u", "origin", "alpha")
	gitIn(t, a, "switch", "-c", "local-only")
	gitIn(t, a, "branch", "alpha", "origin/main") // a local "alpha" hides origin/alpha
	svc := open(t, a)
	if err := svc.Fetch(ctx); err != nil {
		t.Fatal(err)
	}
	got, err := svc.AllBranches(ctx)
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, br := range got {
		n := br.Name
		if br.Remote {
			n += "(r)"
		}
		if br.Current {
			n += "*"
		}
		names = append(names, n)
	}
	want := "local-only*,alpha,main,origin/zeta(r)"
	if strings.Join(names, ",") != want {
		t.Fatalf("branches = %v, want %s", names, want)
	}
}

func TestFetchWithoutOrigin(t *testing.T) {
	isolateGit(t)
	local := newRepo(t, map[string]string{"x.txt": "x"})
	if err := open(t, local).Fetch(ctx); !errors.Is(err, gitsvc.ErrNoUpstreamTarget) {
		t.Fatalf("err = %v", err)
	}
}

func TestCheckoutLocalAndRemote(t *testing.T) {
	_, a, b := remoteAndClones(t)
	gitIn(t, b, "switch", "-c", "feature")
	commitIn(t, b, "f.txt", "f\n", "feature work")
	gitIn(t, b, "push", "-u", "origin", "feature")
	svc := open(t, a)
	if err := svc.Fetch(ctx); err != nil {
		t.Fatal(err)
	}
	if err := svc.Checkout(ctx, "origin/feature"); err != nil {
		t.Fatal(err)
	}
	if got := gitIn(t, a, "rev-parse", "--abbrev-ref", "HEAD"); got != "feature" {
		t.Fatalf("branch = %q", got)
	}
	if got := gitIn(t, a, "rev-parse", "--abbrev-ref", "@{u}"); got != "origin/feature" {
		t.Fatalf("upstream = %q", got)
	}
	if err := svc.Checkout(ctx, "main"); err != nil {
		t.Fatal(err)
	}
	if err := svc.Checkout(ctx, "ghost"); !errors.Is(err, gitsvc.ErrInvalidBranch) {
		t.Fatalf("ghost err = %v", err)
	}
}

func TestCheckoutRefusesChangesThatWouldBeOverwritten(t *testing.T) {
	_, a, b := remoteAndClones(t)
	gitIn(t, b, "switch", "-c", "other")
	commitIn(t, b, "README.md", "other\n", "other readme")
	gitIn(t, b, "push", "-u", "origin", "other")
	svc := open(t, a)
	if err := svc.Fetch(ctx); err != nil {
		t.Fatal(err)
	}
	write(t, a, "README.md", "local edit\n")
	err := svc.Checkout(ctx, "origin/other")
	var ge *gitsvc.GitError
	if !errors.As(err, &ge) || ge.Kind != nil || !strings.Contains(ge.Message, "overwritten") {
		t.Fatalf("err = %v", err)
	}
	if b, _ := os.ReadFile(filepath.Join(a, "README.md")); string(b) != "local edit\n" {
		t.Fatalf("local edit lost: %q", b)
	}
}

func TestCreateBranchValidatesTheName(t *testing.T) {
	_, a, _ := remoteAndClones(t)
	svc := open(t, a)
	for _, bad := range []string{"", " ", "-D", "--force", "a..b", "has space", "x~1"} {
		if err := svc.CreateBranch(ctx, bad); !errors.Is(err, gitsvc.ErrInvalidBranch) {
			t.Fatalf("CreateBranch(%q) err = %v", bad, err)
		}
	}
	if err := svc.CreateBranch(ctx, "feat/new-thing"); err != nil {
		t.Fatal(err)
	}
	if got := gitIn(t, a, "rev-parse", "--abbrev-ref", "HEAD"); got != "feat/new-thing" {
		t.Fatalf("branch = %q", got)
	}
}

func TestPullFastForwardsAndRefusesDiverged(t *testing.T) {
	_, a, b := remoteAndClones(t)
	commitIn(t, b, "b.txt", "b\n", "b1")
	gitIn(t, b, "push")
	svc := open(t, a)
	if err := svc.Pull(ctx); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(a, "b.txt")); err != nil {
		t.Fatalf("pull did not bring b.txt: %v", err)
	}

	commitIn(t, b, "b2.txt", "b\n", "b2")
	gitIn(t, b, "push")
	commitIn(t, a, "a.txt", "a\n", "a1")
	// The user's own config asks for rebase; teamup must still only fast-forward.
	gitIn(t, a, "config", "pull.rebase", "true")
	before := gitIn(t, a, "rev-parse", "HEAD")
	err := svc.Pull(ctx)
	if !errors.Is(err, gitsvc.ErrDiverged) {
		t.Fatalf("diverged err = %v", err)
	}
	if after := gitIn(t, a, "rev-parse", "HEAD"); after != before {
		t.Fatalf("HEAD moved from %s to %s", before, after)
	}
}

func TestPullAndPushNeedSomewhereToGo(t *testing.T) {
	_, a, _ := remoteAndClones(t)
	svc := open(t, a)
	gitIn(t, a, "switch", "-c", "no-upstream")
	if err := svc.Pull(ctx); !errors.Is(err, gitsvc.ErrNoUpstreamTarget) {
		t.Fatalf("pull without upstream err = %v", err)
	}
	gitIn(t, a, "switch", "--detach", "HEAD")
	if err := svc.Push(ctx); !errors.Is(err, gitsvc.ErrNoUpstreamTarget) {
		t.Fatalf("push detached err = %v", err)
	}
	isolateGit(t)
	local := open(t, newRepo(t, map[string]string{"x": "x"}))
	if err := local.Push(ctx); !errors.Is(err, gitsvc.ErrNoUpstreamTarget) {
		t.Fatalf("push without origin err = %v", err)
	}
}

func TestPushPublishesAndIsRejectedWhenBehind(t *testing.T) {
	origin, a, b := remoteAndClones(t)
	svc := open(t, a)
	commitIn(t, a, "a.txt", "a\n", "a1")
	if err := svc.Push(ctx); err != nil {
		t.Fatal(err)
	}
	if got := gitIn(t, origin, "rev-parse", "main"); got != gitIn(t, a, "rev-parse", "HEAD") {
		t.Fatalf("origin main = %s", got)
	}

	gitIn(t, a, "switch", "-c", "fresh")
	commitIn(t, a, "fresh.txt", "f\n", "fresh")
	if err := svc.Push(ctx); err != nil {
		t.Fatal(err)
	}
	if got := gitIn(t, a, "rev-parse", "--abbrev-ref", "@{u}"); got != "origin/fresh" {
		t.Fatalf("published upstream = %q", got)
	}

	gitIn(t, a, "switch", "main")
	gitIn(t, b, "pull", "--ff-only")
	commitIn(t, b, "b.txt", "b\n", "b1")
	gitIn(t, b, "push")
	commitIn(t, a, "a2.txt", "a\n", "a2")
	err := svc.Push(ctx)
	var ge *gitsvc.GitError
	if !errors.Is(err, gitsvc.ErrPushRejected) || !errors.As(err, &ge) || strings.HasPrefix(ge.Message, "hint:") || strings.Contains(ge.Message, "git push --help") {
		t.Fatalf("rejected err = %v", err)
	}
}

func TestCommitOnlyThePickedFiles(t *testing.T) {
	_, a, _ := remoteAndClones(t)
	write(t, a, "README.md", "changed\n")
	write(t, a, "keep out.txt", "not yet\n")
	write(t, a, "new dir/ñandú.txt", "nuevo\n")
	write(t, a, "staged-elsewhere.txt", "staged in the terminal\n")
	gitIn(t, a, "add", "staged-elsewhere.txt")
	svc := open(t, a)
	if err := svc.Commit(ctx, []string{"README.md", "new dir/ñandú.txt"}, "Update readme\n\nand add a file"); err != nil {
		t.Fatal(err)
	}
	files := gitIn(t, a, "show", "--name-only", "--format=", "HEAD")
	if files != "README.md\nnew dir/ñandú.txt" && files != "README.md\n\"new dir/\\303\\261and\\303\\272.txt\"" {
		t.Fatalf("committed = %q", files)
	}
	if msg := gitIn(t, a, "log", "-1", "--format=%B"); msg != "Update readme\n\nand add a file" {
		t.Fatalf("message = %q", msg)
	}
	status := gitIn(t, a, "status", "--porcelain")
	if !strings.Contains(status, "keep out.txt") || !strings.Contains(status, "staged-elsewhere.txt") {
		t.Fatalf("status after commit = %q", status)
	}
}

func TestCommitADeletion(t *testing.T) {
	_, a, _ := remoteAndClones(t)
	if err := os.Remove(filepath.Join(a, "README.md")); err != nil {
		t.Fatal(err)
	}
	if err := open(t, a).Commit(ctx, []string{"README.md"}, "Remove readme"); err != nil {
		t.Fatal(err)
	}
	if got := gitIn(t, a, "show", "--name-status", "--format=", "HEAD"); got != "D\tREADME.md" {
		t.Fatalf("committed = %q", got)
	}
}

func TestCommitRejectsBadInput(t *testing.T) {
	_, a, _ := remoteAndClones(t)
	write(t, a, "README.md", "changed\n")
	svc := open(t, a)
	head := gitIn(t, a, "rev-parse", "HEAD")
	if err := svc.Commit(ctx, []string{"README.md"}, "  \n"); !errors.Is(err, gitsvc.ErrInvalidMessage) {
		t.Fatalf("empty message err = %v", err)
	}
	if err := svc.Commit(ctx, nil, "msg"); !errors.Is(err, gitsvc.ErrNothingToCommit) {
		t.Fatalf("no paths err = %v", err)
	}
	if err := svc.Commit(ctx, []string{"README.md", "../outside"}, "msg"); !errors.Is(err, gitsvc.ErrPathOutsideRepo) {
		t.Fatalf("outside err = %v", err)
	}
	if err := svc.Commit(ctx, []string{"."}, "msg"); !errors.Is(err, gitsvc.ErrPathOutsideRepo) {
		t.Fatalf("root err = %v", err)
	}
	if got := gitIn(t, a, "rev-parse", "HEAD"); got != head {
		t.Fatal("a rejected commit moved HEAD")
	}
}

func TestCommitNothingToCommit(t *testing.T) {
	_, a, _ := remoteAndClones(t)
	err := open(t, a).Commit(ctx, []string{"README.md"}, "no change")
	if !errors.Is(err, gitsvc.ErrNothingToCommit) {
		t.Fatalf("err = %v", err)
	}
}

func TestCommitHookFailureKeepsTheChanges(t *testing.T) {
	_, a, _ := remoteAndClones(t)
	hook := filepath.Join(a, ".git", "hooks", "pre-commit")
	if err := os.WriteFile(hook, []byte("#!/bin/sh\necho 'lint: missing semicolon' >&2\nexit 1\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	write(t, a, "README.md", "changed\n")
	head := gitIn(t, a, "rev-parse", "HEAD")
	err := open(t, a).Commit(ctx, []string{"README.md"}, "Blocked")
	var ge *gitsvc.GitError
	if !errors.As(err, &ge) || ge.Kind != nil || !strings.Contains(ge.Message, "lint: missing semicolon") {
		t.Fatalf("err = %v", err)
	}
	if got := gitIn(t, a, "rev-parse", "HEAD"); got != head {
		t.Fatal("the hook did not stop the commit")
	}
	if b, _ := os.ReadFile(filepath.Join(a, "README.md")); string(b) != "changed\n" {
		t.Fatalf("change lost: %q", b)
	}
}

func TestCommitTakesPathsLiterally(t *testing.T) {
	_, a, _ := remoteAndClones(t)
	write(t, a, "a1.ts", "plain\n")
	write(t, a, "a[1].ts", "brackets\n")
	if err := open(t, a).Commit(ctx, []string{"a[1].ts"}, "Only the bracketed one"); err != nil {
		t.Fatal(err)
	}
	if files := gitIn(t, a, "show", "--name-only", "--format=", "HEAD"); files != "a[1].ts" {
		t.Fatalf("committed = %q", files)
	}
}

func TestNetworkWritesUseTheRepositorysSSHCommand(t *testing.T) {
	if os.Getenv("GIT_SSH_COMMAND") != "" {
		t.Skip("GIT_SSH_COMMAND is set in this environment")
	}
	_, a, _ := remoteAndClones(t)
	marker := filepath.Join(t.TempDir(), "used")
	script := filepath.Join(t.TempDir(), "fake-ssh")
	if err := os.WriteFile(script, []byte("#!/bin/sh\ntouch '"+marker+"'\nexit 1\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	gitIn(t, a, "remote", "set-url", "origin", "ssh://git@example.invalid/repo.git")
	gitIn(t, a, "config", "core.sshCommand", script)
	_ = open(t, a).Fetch(ctx) // fails: the fake ssh exits 1
	if _, err := os.Stat(marker); err != nil {
		t.Fatal("fetch ignored the repository's core.sshCommand")
	}
}

// commitDated commits a file with a fixed author and committer date.
func commitDated(t *testing.T, dir, name, date string) {
	t.Helper()
	write(t, dir, name, date+"\n")
	gitIn(t, dir, "add", "-A")
	cmd := exec.Command("git", "-C", dir, "commit", "-m", name)
	cmd.Env = append(os.Environ(), "GIT_AUTHOR_DATE="+date, "GIT_COMMITTER_DATE="+date)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("commit: %v\n%s", err, out)
	}
}

func TestRecentBranchesNewestFirst(t *testing.T) {
	_, a, b := remoteAndClones(t)
	gitIn(t, b, "switch", "-c", "mate")
	commitDated(t, b, "m.txt", "2030-01-03T00:00:00Z")
	gitIn(t, b, "push", "-u", "origin", "mate")
	gitIn(t, b, "switch", "-c", "shared")
	commitDated(t, b, "s.txt", "2030-01-01T00:00:00Z")
	gitIn(t, b, "push", "-u", "origin", "shared")
	gitIn(t, a, "fetch", "origin")
	gitIn(t, a, "branch", "shared", "origin/shared") // a local "shared" hides origin/shared
	gitIn(t, a, "switch", "-c", "mine")
	commitDated(t, a, "x.txt", "2030-01-02T00:00:00Z")
	svc := open(t, a)

	got, err := svc.RecentBranches(ctx, 10)
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, br := range got {
		n := br.Name
		if br.Remote {
			n += "(r)"
		}
		if br.Current {
			n += "*"
		}
		names = append(names, n)
	}
	if want := "origin/mate(r),mine*,shared,main"; strings.Join(names, ",") != want {
		t.Fatalf("branches = %v, want %s", names, want)
	}
	if got[0].Author != "test" || !strings.HasPrefix(got[0].CommittedAt, "2030-01-03") {
		t.Fatalf("first = %+v", got[0])
	}

	two, err := svc.RecentBranches(ctx, 2)
	if err != nil || len(two) != 2 || two[1].Name != "mine" {
		t.Fatalf("limit 2 = %+v, %v", two, err)
	}
}

func runGit(dir string, args ...string) (string, error) {
	out, err := exec.Command("git", append([]string{"-C", dir}, args...)...).CombinedOutput()
	return strings.TrimSpace(string(out)), err
}
