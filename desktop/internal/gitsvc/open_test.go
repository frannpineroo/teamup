package gitsvc_test

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/frannpineroo/teamup/desktop/internal/gitsvc"
)

// appendConfig adds raw lines to the repository's .git/config, as git itself would.
func appendConfig(t *testing.T, dir, lines string) {
	t.Helper()
	f, err := os.OpenFile(filepath.Join(dir, ".git", "config"), os.O_APPEND|os.O_WRONLY, 0)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	if _, err := f.WriteString(lines); err != nil {
		t.Fatal(err)
	}
}

// git sets extensions.worktreeConfig (format version 0) when worktrees use per-worktree
// config; VS Code and agent CLIs that create worktrees leave it on the main clone.
func TestRepoWithWorktreeConfigExtensionOpens(t *testing.T) {
	dir := newRepo(t, map[string]string{"a.txt": "a"})
	appendConfig(t, dir, "[remote \"origin\"]\n\turl = https://github.com/acme/app.git\n[extensions]\n\tworktreeConfig = true\n")
	want, err := filepath.EvalSymlinks(dir)
	if err != nil {
		t.Fatal(err)
	}

	root, err := gitsvc.IsRepo(dir)
	if err != nil || root != want {
		t.Fatalf("IsRepo = %q, %v; want %q", root, err, want)
	}
	url, err := gitsvc.OriginURL(dir)
	if err != nil || url != "https://github.com/acme/app.git" {
		t.Fatalf("OriginURL = %q, %v", url, err)
	}
	svc, err := gitsvc.Open(ctx, dir, gitsvc.Options{})
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	if head, err := svc.Head(ctx); err != nil || len(head) != 40 {
		t.Fatalf("Head = %q, %v", head, err)
	}
	cfg, err := os.ReadFile(filepath.Join(dir, ".git", "config"))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(cfg), "worktreeConfig = true") {
		t.Fatalf("opening the repository rewrote its config:\n%s", cfg)
	}
}

// Extensions that change how objects are stored still refuse to open.
func TestRepoWithUnknownExtensionIsNotARepo(t *testing.T) {
	dir := newRepo(t, map[string]string{"a.txt": "a"})
	appendConfig(t, dir, "[extensions]\n\tobjectFormat = sha256\n")

	if _, err := gitsvc.IsRepo(dir); !errors.Is(err, gitsvc.ErrNotRepo) {
		t.Fatalf("IsRepo err = %v, want ErrNotRepo", err)
	}
}
