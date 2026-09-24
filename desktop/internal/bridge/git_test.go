package bridge_test

import (
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/go-git/go-git/v5"
	"github.com/go-git/go-git/v5/plumbing"
	"github.com/go-git/go-git/v5/plumbing/object"

	"github.com/frannpineroo/teamup/desktop/internal/auth"
	"github.com/frannpineroo/teamup/desktop/internal/bridge"
	"github.com/frannpineroo/teamup/desktop/internal/fakeserver"
)

func initRepo(t *testing.T, dir string) string {
	t.Helper()
	repo, err := git.PlainInitWithOptions(dir, &git.PlainInitOptions{
		InitOptions: git.InitOptions{DefaultBranch: plumbing.NewBranchReferenceName("main")},
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(dir, "src"), 0o755); err != nil {
		t.Fatal(err)
	}
	for name, body := range map[string]string{"README.md": "hi\n", "src/app.go": "package app\n"} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	wt, err := repo.Worktree()
	if err != nil {
		t.Fatal(err)
	}
	if err := wt.AddWithOptions(&git.AddOptions{All: true}); err != nil {
		t.Fatal(err)
	}
	sig := &object.Signature{Name: "test", Email: "test@example.test", When: time.Unix(1700000000, 0)}
	if _, err := wt.Commit("initial", &git.CommitOptions{Author: sig, Committer: sig}); err != nil {
		t.Fatal(err)
	}
	r, err := filepath.EvalSymlinks(dir)
	if err != nil {
		t.Fatal(err)
	}
	return r
}

// gitBridge is a signed-in bridge with workspace "ws" active.
func gitBridge(t *testing.T) *bridge.Bridge {
	t.Helper()
	b, _ := signedInBridge(t, fakeserver.New(t), &auth.MemKeychain{})
	if _, err := b.Snapshot("ws"); err != nil {
		t.Fatal(err)
	}
	return b
}

func TestWorkspaceFolderLifecycle(t *testing.T) {
	b := gitBridge(t)
	if f, err := b.WorkspaceFolder(); err != nil || f.State != "none" || f.Branch != "" {
		t.Fatalf("before link = %+v, %v", f, err)
	}
	_, err := b.GitTree("")
	assertCode(t, err, "not_linked")

	_, err = b.OpenWorkspace(t.TempDir())
	assertCode(t, err, "not_a_repo")

	root := initRepo(t, t.TempDir())
	f, err := b.OpenWorkspace(filepath.Join(root, "src"))
	if err != nil || f.State != "linked" || f.Path != root || f.Branch != "main" {
		t.Fatalf("linked = %+v, %v (a subfolder links the repository root)", f, err)
	}
	tree, err := b.GitTree("")
	if err != nil || !strings.Contains(string(tree), `"README.md"`) {
		t.Fatalf("tree = %s, %v", tree, err)
	}
	status, err := b.GitStatus()
	if err != nil || !strings.Contains(string(status), `"changes":[]`) {
		t.Fatalf("status = %s, %v", status, err)
	}
	file, err := b.GitFile("README.md", "")
	var content struct{ Content string }
	if err != nil || json.Unmarshal(file, &content) != nil || content.Content != "hi\n" {
		t.Fatalf("file = %s, %v", file, err)
	}
	_, err = b.GitFile("../outside", "")
	assertCode(t, err, "bad_request")
	_, err = b.GitFile("nope.txt", "")
	assertCode(t, err, "not_found")
	if branches, err := b.GitBranches(); err != nil || len(branches) != 1 || branches[0] != "main" {
		t.Fatalf("branches = %v, %v", branches, err)
	}
	if head, err := b.GitHead(); err != nil || len(head) != 40 {
		t.Fatalf("head = %q, %v", head, err)
	}

	// The folder disappears while the app is open.
	if err := os.Rename(root, root+"-moved"); err != nil {
		t.Fatal(err)
	}
	if f, err := b.WorkspaceFolder(); err != nil || f.State != "missing" || f.Path != root {
		t.Fatalf("after move = %+v, %v", f, err)
	}
	_, err = b.GitTree("")
	assertCode(t, err, "not_linked")
}

func TestCloneWorkspace(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git is not installed")
	}
	b := gitBridge(t)
	remote := initRepo(t, filepath.Join(t.TempDir(), "app"))
	parent := t.TempDir()
	f, err := b.CloneWorkspace(remote, parent)
	want, _ := filepath.EvalSymlinks(filepath.Join(parent, "app"))
	if err != nil || f.State != "linked" || f.Path != want {
		t.Fatalf("clone = %+v, %v", f, err)
	}
	_, err = b.CloneWorkspace(remote, parent)
	assertCode(t, err, "destination_exists")
	_, err = b.CloneWorkspace(filepath.Join(t.TempDir(), "ghost"), t.TempDir())
	assertCode(t, err, "clone_failed")
	_, err = b.CloneWorkspace("", parent)
	assertCode(t, err, "bad_request")
}

func TestPickWorkspaceFolder(t *testing.T) {
	b := gitBridge(t)
	b.PickFolder = func() (string, error) { return "", nil }
	if p, err := b.PickWorkspaceFolder(); err != nil || p != "" {
		t.Fatalf("cancelled = %q, %v", p, err)
	}
	b.PickFolder = func() (string, error) { return "/code/app", nil }
	if p, err := b.PickWorkspaceFolder(); err != nil || p != "/code/app" {
		t.Fatalf("picked = %q, %v", p, err)
	}
}

func TestGitWithoutAnActiveWorkspace(t *testing.T) {
	b, _ := signedInBridge(t, fakeserver.New(t), &auth.MemKeychain{})
	if f, err := b.WorkspaceFolder(); err != nil || f.State != "none" {
		t.Fatalf("folder = %+v, %v", f, err)
	}
	_, err := b.OpenWorkspace(t.TempDir())
	assertCode(t, err, "bad_request")
}
