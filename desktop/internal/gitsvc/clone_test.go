package gitsvc_test

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"github.com/frannpineroo/teamup/desktop/internal/gitsvc"
)

func needGit(t *testing.T) {
	t.Helper()
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git is not installed")
	}
}

func resolved(t *testing.T, p string) string {
	t.Helper()
	r, err := filepath.EvalSymlinks(p)
	if err != nil {
		t.Fatal(err)
	}
	return r
}

func TestRepoName(t *testing.T) {
	cases := map[string]string{
		"https://github.com/org/app.git": "app",
		"https://github.com/org/app/":    "app",
		"git@github.com:org/app.git":     "app",
		"/local/path/app":                "app",
		"":                               "",
		"https://github.com/":            "github.com",
		"..":                             "",
	}
	for url, want := range cases {
		if got := gitsvc.RepoName(url); got != want {
			t.Errorf("RepoName(%q) = %q, want %q", url, got, want)
		}
	}
}

func TestIsRepoFindsTheRootFromASubfolder(t *testing.T) {
	dir := newRepo(t, map[string]string{"src/a.go": "package a"})
	root, err := gitsvc.IsRepo(filepath.Join(dir, "src"))
	if err != nil || root != resolved(t, dir) {
		t.Fatalf("root = %q, %v", root, err)
	}
	if _, err := gitsvc.IsRepo(t.TempDir()); !errors.Is(err, gitsvc.ErrNotRepo) {
		t.Fatalf("plain folder err = %v", err)
	}
	if _, err := gitsvc.IsRepo(filepath.Join(t.TempDir(), "nope")); !errors.Is(err, gitsvc.ErrNotRepo) {
		t.Fatalf("missing folder err = %v", err)
	}
}

func TestCloneFromALocalRemote(t *testing.T) {
	needGit(t)
	src := filepath.Join(t.TempDir(), "app")
	if err := os.MkdirAll(src, 0o755); err != nil {
		t.Fatal(err)
	}
	remote := newRepoAt(t, src, map[string]string{"README.md": "hi\n"})
	parent := t.TempDir()
	dest, err := gitsvc.Clone(ctx, remote, parent)
	if err != nil {
		t.Fatal(err)
	}
	if dest != filepath.Join(parent, "app") {
		t.Fatalf("dest = %q", dest)
	}
	if b, err := os.ReadFile(filepath.Join(dest, "README.md")); err != nil || string(b) != "hi\n" {
		t.Fatalf("README = %q, %v", b, err)
	}
	if _, err := gitsvc.Clone(ctx, remote, parent); !errors.Is(err, gitsvc.ErrDestinationExists) {
		t.Fatalf("second clone err = %v", err)
	}
}

func TestCloneFailureRemovesOnlyWhatItCreated(t *testing.T) {
	needGit(t)
	parent := t.TempDir()
	missing := filepath.Join(t.TempDir(), "ghost")
	_, err := gitsvc.Clone(ctx, missing, parent)
	var ce *gitsvc.CloneError
	if !errors.Is(err, gitsvc.ErrCloneFailed) || !errors.As(err, &ce) || ce.Message == "" {
		t.Fatalf("err = %v", err)
	}
	if _, err := os.Stat(filepath.Join(parent, "ghost")); !os.IsNotExist(err) {
		t.Fatalf("partial clone left behind: %v", err)
	}
	// A pre-existing empty destination survives a failed clone.
	if err := os.Mkdir(filepath.Join(parent, "ghost"), 0o755); err != nil {
		t.Fatal(err)
	}
	if _, err := gitsvc.Clone(ctx, missing, parent); !errors.Is(err, gitsvc.ErrCloneFailed) {
		t.Fatalf("err = %v", err)
	}
	if info, err := os.Stat(filepath.Join(parent, "ghost")); err != nil || !info.IsDir() {
		t.Fatalf("pre-existing folder removed: %v", err)
	}
}

func TestCloneWithoutGit(t *testing.T) {
	t.Setenv("PATH", t.TempDir())
	if _, err := gitsvc.Clone(ctx, "https://example.test/app.git", t.TempDir()); !errors.Is(err, gitsvc.ErrGitMissing) {
		t.Fatalf("err = %v", err)
	}
}

func TestCloneRejectsAURLWithoutAName(t *testing.T) {
	if _, err := gitsvc.Clone(ctx, "", t.TempDir()); !errors.Is(err, gitsvc.ErrInvalidURL) {
		t.Fatalf("err = %v", err)
	}
}
