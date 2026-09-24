package gitsvc_test

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/go-git/go-git/v5"
	"github.com/go-git/go-git/v5/plumbing"
	"github.com/go-git/go-git/v5/plumbing/object"

	"github.com/frannpineroo/teamup/desktop/internal/gitsvc"
)

var ctx = context.Background()

// newRepoAt creates a repository in dir on branch main with files committed.
func newRepoAt(t *testing.T, dir string, files map[string]string) string {
	t.Helper()
	if _, err := git.PlainInitWithOptions(dir, &git.PlainInitOptions{
		InitOptions: git.InitOptions{DefaultBranch: plumbing.NewBranchReferenceName("main")},
	}); err != nil {
		t.Fatal(err)
	}
	for name, body := range files {
		write(t, dir, name, body)
	}
	commitAll(t, dir, "initial")
	return dir
}

func newRepo(t *testing.T, files map[string]string) string {
	t.Helper()
	return newRepoAt(t, t.TempDir(), files)
}

func write(t *testing.T, dir, name, body string) {
	t.Helper()
	p := filepath.Join(dir, filepath.FromSlash(name))
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
}

func commitAll(t *testing.T, dir, msg string) {
	t.Helper()
	repo, err := git.PlainOpen(dir)
	if err != nil {
		t.Fatal(err)
	}
	wt, err := repo.Worktree()
	if err != nil {
		t.Fatal(err)
	}
	if err := wt.AddWithOptions(&git.AddOptions{All: true}); err != nil {
		t.Fatal(err)
	}
	sig := &object.Signature{Name: "test", Email: "test@example.test", When: time.Unix(1700000000, 0)}
	if _, err := wt.Commit(msg, &git.CommitOptions{Author: sig, Committer: sig, AllowEmptyCommits: true}); err != nil {
		t.Fatal(err)
	}
}

func open(t *testing.T, dir string) *gitsvc.Service {
	t.Helper()
	s, err := gitsvc.Open(ctx, dir, gitsvc.Options{})
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func filePaths(n *gitsvc.FileNode) []string {
	var out []string
	var walk func(*gitsvc.FileNode)
	walk = func(n *gitsvc.FileNode) {
		if n.Kind == gitsvc.KindFile {
			out = append(out, n.Path)
		}
		for _, c := range n.Children {
			walk(c)
		}
	}
	walk(n)
	slices.Sort(out)
	return out
}

func TestTreeHonoursGitignore(t *testing.T) {
	dir := newRepo(t, map[string]string{".gitignore": "build/\n", "src/app.go": "package app\n"})
	write(t, dir, "build/out.bin", "x")
	write(t, dir, "notes.md", "untracked\n")
	tree, err := open(t, dir).Tree(ctx, "")
	if err != nil {
		t.Fatal(err)
	}
	got := filePaths(tree)
	want := []string{".gitignore", "notes.md", "src/app.go"}
	if !slices.Equal(got, want) {
		t.Fatalf("tree = %v, want %v", got, want)
	}
}

func TestFileContentTextBinaryAndTruncated(t *testing.T) {
	dir := newRepo(t, map[string]string{"a.txt": "hello\n", "img.bin": "\x00\x01\x02"})
	write(t, dir, "big.txt", strings.Repeat("x", 64))
	s, err := gitsvc.Open(ctx, dir, gitsvc.Options{MaxFileBytes: 16})
	if err != nil {
		t.Fatal(err)
	}
	text, err := s.FileContent(ctx, "a.txt", "")
	if err != nil || text.Content != "hello\n" || text.Binary {
		t.Fatalf("text = %+v, %v", text, err)
	}
	bin, err := s.FileContent(ctx, "img.bin", "")
	if err != nil || !bin.Binary || bin.Content != "" {
		t.Fatalf("binary = %+v, %v", bin, err)
	}
	big, err := s.FileContent(ctx, "big.txt", "")
	if err != nil || !big.Truncated || len(big.Content) != 16 {
		t.Fatalf("truncated = %+v, %v", big, err)
	}
	if _, err := s.FileContent(ctx, "missing.txt", ""); !errors.Is(err, gitsvc.ErrNotFound) {
		t.Fatalf("missing err = %v", err)
	}
}

func TestPathsOutsideTheRepoAreRejected(t *testing.T) {
	s := open(t, newRepo(t, map[string]string{"a.txt": "a"}))
	for _, p := range []string{"../x", "/etc/passwd", ".git/config", "a/../../x"} {
		if _, err := s.FileContent(ctx, p, ""); !errors.Is(err, gitsvc.ErrPathOutsideRepo) {
			t.Fatalf("%q: err = %v", p, err)
		}
	}
}

func TestDiffAgainstHead(t *testing.T) {
	dir := newRepo(t, map[string]string{"a.txt": "one\ntwo\n"})
	write(t, dir, "a.txt", "one\nTWO\n")
	lines, err := open(t, dir).Diff(ctx, "a.txt", "", "")
	if err != nil {
		t.Fatal(err)
	}
	var kinds []string
	for _, l := range lines {
		kinds = append(kinds, l.Type+":"+l.Text)
	}
	want := []string{"ctx:one", "del:two", "add:TWO"}
	if !slices.Equal(kinds, want) {
		t.Fatalf("diff = %v, want %v", kinds, want)
	}
}

func TestStatusChanges(t *testing.T) {
	dir := newRepo(t, map[string]string{"keep.txt": "k", "edit.txt": "v1", "gone.txt": "g"})
	write(t, dir, "edit.txt", "v2")
	write(t, dir, "new.txt", "n")
	write(t, dir, "staged.txt", "s")
	if err := os.Remove(filepath.Join(dir, "gone.txt")); err != nil {
		t.Fatal(err)
	}
	repo, err := git.PlainOpen(dir)
	if err != nil {
		t.Fatal(err)
	}
	wt, err := repo.Worktree()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := wt.Add("staged.txt"); err != nil {
		t.Fatal(err)
	}
	st, err := open(t, dir).Status(ctx)
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, c := range st.Changes {
		got = append(got, c.Kind+":"+c.Path)
	}
	want := []string{"modified:edit.txt", "deleted:gone.txt", "added:new.txt", "added:staged.txt"}
	if !slices.Equal(got, want) {
		t.Fatalf("changes = %v, want %v", got, want)
	}
}

func TestStatusChangesEmptyWhenClean(t *testing.T) {
	st, err := open(t, newRepo(t, map[string]string{"a.txt": "a"})).Status(ctx)
	if err != nil || st.Changes == nil || len(st.Changes) != 0 {
		t.Fatalf("clean status = %+v, %v (changes must be [] not null)", st, err)
	}
}

func TestBranchesAndHead(t *testing.T) {
	s := open(t, newRepo(t, map[string]string{"a.txt": "a"}))
	branch, err := s.CurrentBranch(ctx)
	if err != nil || branch != "main" {
		t.Fatalf("branch = %q, %v", branch, err)
	}
	head, err := s.Head(ctx)
	if err != nil || len(head) != 40 {
		t.Fatalf("head = %q, %v", head, err)
	}
	branches, err := s.Branches(ctx)
	if err != nil || len(branches) != 1 || branches[0].Name != "main" || !branches[0].Current {
		t.Fatalf("branches = %+v, %v", branches, err)
	}
}

// Git also ignores the user's global patterns: core.excludesfile, or by default
// $XDG_CONFIG_HOME/git/ignore (~/.config/git/ignore). macOS users put .DS_Store there.
func TestGlobalIgnoresHideFilesFromTreeAndStatus(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("XDG_CONFIG_HOME", "")
	write(t, home, ".config/git/ignore", ".DS_Store\n")

	dir := newRepo(t, map[string]string{"a.txt": "a"})
	write(t, dir, ".DS_Store", "finder")
	write(t, dir, "src/.DS_Store", "finder")
	write(t, dir, "notes.md", "untracked")
	s := open(t, dir)
	tree, err := s.Tree(ctx, "")
	if err != nil {
		t.Fatal(err)
	}
	if got, want := filePaths(tree), []string{"a.txt", "notes.md"}; !slices.Equal(got, want) {
		t.Fatalf("tree = %v, want %v", got, want)
	}
	st, err := s.Status(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(st.Changes) != 1 || st.Changes[0].Path != "notes.md" {
		t.Fatalf("changes = %+v", st.Changes)
	}
}

func TestCoreExcludesfileIsHonoured(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("XDG_CONFIG_HOME", "")
	write(t, home, "ignores/global", "*.log\n")
	write(t, home, ".gitconfig", "[core]\n\texcludesfile = "+filepath.Join(home, "ignores/global")+"\n")

	dir := newRepo(t, map[string]string{"a.txt": "a"})
	write(t, dir, "debug.log", "noise")
	st, err := open(t, dir).Status(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(st.Changes) != 0 {
		t.Fatalf("changes = %+v", st.Changes)
	}
}
