package gitsvc

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"testing"
)

func filesGit(t *testing.T, root string, args ...string) {
	t.Helper()
	cmd := exec.Command("git", append([]string{"-C", root}, args...)...)
	cmd.Env = append(os.Environ(), "GIT_CONFIG_GLOBAL=/dev/null", "GIT_CONFIG_NOSYSTEM=1")
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("git %v: %v\n%s", args, err, out)
	}
}

func filesWrite(t *testing.T, root, name string) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(root, name), []byte("file\n"), 0o644); err != nil {
		t.Fatal(err)
	}
}

func filesRepo(t *testing.T) string {
	t.Helper()
	root, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	filesGit(t, root, "init", "-b", "main")
	filesWrite(t, root, "tracked.txt")
	filesGit(t, root, "add", "tracked.txt")
	filesGit(t, root, "-c", "user.name=test", "-c", "user.email=test@example.test", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", "commit", "-m", "initial")
	return root
}

func listTestFiles(t *testing.T, root string) ([]string, bool) {
	t.Helper()
	svc, err := Open(context.Background(), root, Options{})
	if err != nil {
		t.Fatal(err)
	}
	files, truncated, err := svc.ListFiles(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	return files, truncated
}

func TestListFilesRespectsGitignore(t *testing.T) {
	root := filesRepo(t)
	if err := os.WriteFile(filepath.Join(root, ".gitignore"), []byte("ignored.txt\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	filesWrite(t, root, "ignored.txt")
	filesWrite(t, root, "new file.txt")
	// A modified tracked file is emitted only once by --cached --others.
	filesWrite(t, root, "tracked.txt")
	got, truncated := listTestFiles(t, root)
	slices.Sort(got)
	if !slices.Equal(got, []string{".gitignore", "new file.txt", "tracked.txt"}) || truncated {
		t.Fatalf("files = %v, truncated = %v", got, truncated)
	}
}

func TestListFilesSkipsDeletedFiles(t *testing.T) {
	root := filesRepo(t)
	if err := os.Remove(filepath.Join(root, "tracked.txt")); err != nil {
		t.Fatal(err)
	}
	got, truncated := listTestFiles(t, root)
	if got == nil || len(got) != 0 || truncated {
		t.Fatalf("files = %#v, truncated = %v", got, truncated)
	}
}

func TestListFilesInLinkedWorktree(t *testing.T) {
	root := filesRepo(t)
	worktree := filepath.Join(t.TempDir(), "linked")
	filesGit(t, root, "worktree", "add", "-b", "linked", worktree)
	filesWrite(t, root, "main-only.txt")
	filesWrite(t, worktree, "linked-only.txt")
	got, truncated := listTestFiles(t, worktree)
	slices.Sort(got)
	if !slices.Equal(got, []string{"linked-only.txt", "tracked.txt"}) || truncated {
		t.Fatalf("files = %v, truncated = %v", got, truncated)
	}
}

func TestListFilesCaps(t *testing.T) {
	old := maxListFiles
	maxListFiles = 2
	t.Cleanup(func() { maxListFiles = old })
	root := filesRepo(t)
	filesWrite(t, root, "new.txt")
	got, truncated := listTestFiles(t, root)
	if len(got) != 2 || truncated {
		t.Fatalf("at cap = %v, %v", got, truncated)
	}
	filesWrite(t, root, "overflow.txt")
	got, truncated = listTestFiles(t, root)
	if len(got) != 2 || !truncated {
		t.Fatalf("over cap = %v, %v", got, truncated)
	}
}
