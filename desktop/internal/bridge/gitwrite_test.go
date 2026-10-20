package bridge_test

import (
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/frannpineroo/teamup/desktop/internal/bridge"
	"github.com/frannpineroo/teamup/desktop/internal/gitsvc"
)

func isolateGit(t *testing.T) {
	t.Helper()
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git is not installed")
	}
	cfg := filepath.Join(t.TempDir(), "gitconfig")
	body := "[user]\n\tname = test\n\temail = test@example.test\n[init]\n\tdefaultBranch = main\n[commit]\n\tgpgsign = false\n"
	if err := os.WriteFile(cfg, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Setenv("GIT_CONFIG_GLOBAL", cfg)
	t.Setenv("GIT_CONFIG_NOSYSTEM", "1")
}

func sh(t *testing.T, dir string, args ...string) string {
	t.Helper()
	out, err := exec.Command("git", append([]string{"-C", dir}, args...)...).CombinedOutput()
	if err != nil {
		t.Fatalf("git %v: %v\n%s", args, err, out)
	}
	return strings.TrimSpace(string(out))
}

// linkedClone returns a bridge whose active workspace is linked to a clone of a bare
// origin, plus a second clone ("teammate") of the same origin.
func linkedClone(t *testing.T) (*bridge.Bridge, string, string) {
	t.Helper()
	isolateGit(t)
	root := t.TempDir()
	origin := filepath.Join(root, "origin.git")
	sh(t, root, "init", "--bare", "-b", "main", origin)
	mate := filepath.Join(root, "mate")
	sh(t, root, "clone", origin, mate)
	if err := os.WriteFile(filepath.Join(mate, "README.md"), []byte("hi\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	sh(t, mate, "add", "-A")
	sh(t, mate, "commit", "-m", "initial")
	sh(t, mate, "push", "-u", "origin", "main")
	mine := filepath.Join(root, "mine")
	sh(t, root, "clone", origin, mine)
	b := gitBridge(t)
	if _, err := b.OpenWorkspace(mine); err != nil {
		t.Fatal(err)
	}
	mine, _ = filepath.EvalSymlinks(mine)
	return b, mine, mate
}

func TestGitWriteFlowThroughTheBridge(t *testing.T) {
	b, mine, mate := linkedClone(t)
	if st, err := b.GitSync(); err != nil || st.Upstream != "origin/main" || !st.HasRemote {
		t.Fatalf("sync = %+v, %v", st, err)
	}
	if err := os.WriteFile(filepath.Join(mine, "a.txt"), []byte("a\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(mine, "b.txt"), []byte("b\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := b.GitCommit(`["a.txt"]`, "Add a"); err != nil {
		t.Fatal(err)
	}
	if st, _ := b.GitSync(); st.Ahead != 1 {
		t.Fatalf("after commit = %+v", st)
	}
	if err := b.GitPush(); err != nil {
		t.Fatal(err)
	}
	f, err := b.GitCreateBranch("feature-x")
	if err != nil || f.Branch != "feature-x" {
		t.Fatalf("create = %+v, %v", f, err)
	}
	if err := b.GitPush(); err != nil { // publishes
		t.Fatal(err)
	}
	f, err = b.GitCheckout("main")
	if err != nil || f.Branch != "main" {
		t.Fatalf("checkout = %+v, %v", f, err)
	}
	sh(t, mate, "pull", "--ff-only")
	if err := os.WriteFile(filepath.Join(mate, "m.txt"), []byte("m\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	sh(t, mate, "add", "-A")
	sh(t, mate, "commit", "-m", "mate")
	sh(t, mate, "push")
	if err := b.GitFetch(); err != nil {
		t.Fatal(err)
	}
	if st, _ := b.GitSync(); st.Behind != 1 {
		t.Fatalf("behind = %+v", st)
	}
	if err := b.GitPull(); err != nil {
		t.Fatal(err)
	}
	branches, err := b.GitAllBranches()
	if err != nil || len(branches) < 2 || branches[0].Name != "main" || !branches[0].Current {
		t.Fatalf("branches = %+v, %v", branches, err)
	}
	recent, err := b.GitRecentBranches(5)
	if err != nil || len(recent) == 0 || len(recent) > 5 || !slices.ContainsFunc(recent, func(r gitsvc.RecentBranch) bool { return r.Name == "main" && r.Current }) {
		t.Fatalf("recent = %+v, %v", recent, err)
	}
	if err := os.WriteFile(filepath.Join(mine, "001.sql"), []byte("CREATE TABLE t (id int);"), 0o644); err != nil {
		t.Fatal(err)
	}
	sc, err := b.GitSchema("")
	if err != nil || sc.Current == nil || len(sc.Current.Tables) != 1 || sc.Current.Tables[0].Name != "t" {
		t.Fatalf("schema = %+v, %v", sc, err)
	}
}

func TestGitWriteErrorCodes(t *testing.T) {
	b, mine, mate := linkedClone(t)
	assertCode(t, b.GitCommit(`["README.md"]`, "   "), "bad_request")
	assertCode(t, b.GitCommit(`not json`, "msg"), "bad_request")
	assertCode(t, b.GitCommit(`["README.md"]`, "nothing changed"), "nothing_to_commit")
	_, err := b.GitCreateBranch("-D")
	assertCode(t, err, "invalid_branch")
	_, err = b.GitCheckout("ghost")
	assertCode(t, err, "invalid_branch")

	// Diverged pull and rejected push.
	if err := os.WriteFile(filepath.Join(mate, "m.txt"), []byte("m\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	sh(t, mate, "add", "-A")
	sh(t, mate, "commit", "-m", "mate")
	sh(t, mate, "push")
	if err := os.WriteFile(filepath.Join(mine, "x.txt"), []byte("x\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := b.GitCommit(`["x.txt"]`, "mine"); err != nil {
		t.Fatal(err)
	}
	assertCode(t, b.GitPush(), "push_rejected")
	if err := b.GitFetch(); err != nil {
		t.Fatal(err)
	}
	assertCode(t, b.GitPull(), "diverged")

	// Nowhere to go.
	sh(t, mine, "switch", "--detach", "HEAD")
	assertCode(t, b.GitPush(), "no_upstream")

	// A failing hook reaches the page with git's message.
	sh(t, mine, "switch", "main")
	hook := filepath.Join(mine, ".git", "hooks", "pre-commit")
	if err := os.WriteFile(hook, []byte("#!/bin/sh\necho 'lint failed' >&2\nexit 1\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(mine, "y.txt"), []byte("y\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	err = b.GitCommit(`["y.txt"]`, "blocked")
	assertCode(t, err, "git_failed")
	if !strings.Contains(err.Error(), "lint failed") {
		t.Fatalf("message = %v", err)
	}
}

func TestGitWritesNeedALinkedFolder(t *testing.T) {
	b := gitBridge(t)
	_, err := b.GitSync()
	assertCode(t, err, "not_linked")
	assertCode(t, b.GitPush(), "not_linked")
}

func TestGitCompareThroughTheBridge(t *testing.T) {
	b, _, mate := linkedClone(t)
	sh(t, mate, "switch", "-c", "feat")
	if err := os.WriteFile(filepath.Join(mate, "f.txt"), []byte("f\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	sh(t, mate, "add", "-A")
	sh(t, mate, "commit", "-m", "f")
	sh(t, mate, "push", "-u", "origin", "feat")
	if err := b.GitFetch(); err != nil {
		t.Fatal(err)
	}
	cmp, err := b.GitCompare("main", "feat")
	if err != nil || len(cmp.Files) != 1 || cmp.Files[0].Path != "f.txt" {
		t.Fatalf("compare = %+v, %v", cmp, err)
	}
	if base, err := b.GitDefaultBase(); err != nil || base != "main" {
		t.Fatalf("default base = %q, %v", base, err)
	}
	if merged, err := b.GitIsMerged(cmp.HeadSha, "main"); err != nil || merged {
		t.Fatalf("merged = %v, %v", merged, err)
	}
	_, err = b.GitCompare("main", "ghost")
	assertCode(t, err, "branch_not_pushed")
	_, err = b.GitCompare("ghost", "feat")
	assertCode(t, err, "unknown_ref")
}
