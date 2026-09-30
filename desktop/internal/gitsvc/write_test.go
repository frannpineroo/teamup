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
