package gitsvc

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func withSearchDirs(t *testing.T, dirs ...string) {
	t.Helper()
	old := gitSearchDirs
	gitSearchDirs = dirs
	t.Cleanup(func() { gitSearchDirs = old })
}

func TestCloneWithoutGit(t *testing.T) {
	withSearchDirs(t)
	t.Setenv("PATH", t.TempDir())
	if _, err := Clone(context.Background(), "https://example.test/app.git", t.TempDir()); !errors.Is(err, ErrGitMissing) {
		t.Fatalf("err = %v", err)
	}
}

// macOS ships /usr/bin/git as a stub that fails until the Command Line Tools are installed.
func TestAGitThatCannotRunCountsAsMissing(t *testing.T) {
	withSearchDirs(t)
	bin := t.TempDir()
	stub := "#!/bin/sh\necho 'xcrun: error: invalid active developer path' >&2\nexit 1\n"
	if err := os.WriteFile(filepath.Join(bin, "git"), []byte(stub), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin)
	if _, err := Clone(context.Background(), "https://example.test/app.git", t.TempDir()); !errors.Is(err, ErrGitMissing) {
		t.Fatalf("err = %v", err)
	}
}

// An app opened from Finder gets a minimal PATH without Homebrew; git and its helpers
// (git-lfs) are still found in the usual prefixes, and the clone runs with them on PATH.
func TestGitIsFoundOutsideAMinimalPATH(t *testing.T) {
	real, err := exec.LookPath("git")
	if err != nil {
		t.Skip("git is not installed")
	}
	bin := t.TempDir()
	if err := os.Symlink(real, filepath.Join(bin, "git")); err != nil {
		t.Fatal(err)
	}
	withSearchDirs(t, bin)
	t.Setenv("PATH", t.TempDir())
	found, path, err := findGit(context.Background())
	if err != nil || found != filepath.Join(bin, "git") {
		t.Fatalf("git = %q, %v", found, err)
	}
	if !strings.Contains(path, bin) {
		t.Fatalf("clone PATH %q lacks %q", path, bin)
	}
}
