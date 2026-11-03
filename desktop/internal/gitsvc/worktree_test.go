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

	"github.com/frannpineroo/teamup/desktop/internal/gitsvc"
)

// repoWithWorktree makes a repository on main with a linked worktree on feat, next to it.
func repoWithWorktree(t *testing.T) (repo, wt string) {
	t.Helper()
	isolateGit(t)
	root, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	repo = filepath.Join(root, "repo")
	if err := os.MkdirAll(repo, 0o755); err != nil {
		t.Fatal(err)
	}
	gitIn(t, repo, "init", "-b", "main")
	commitIn(t, repo, "a.txt", "a\n", "first")
	wt = filepath.Join(root, "repo.worktrees", "x")
	gitIn(t, repo, "worktree", "add", "-b", "feat", wt)
	return repo, wt
}

func assertSeesItsBranch(t *testing.T, wt string) {
	t.Helper()
	ctx := context.Background()
	write(t, wt, "b.txt", "b\n")
	s, err := gitsvc.Open(ctx, wt, gitsvc.Options{})
	if err != nil {
		t.Fatal(err)
	}
	if s.Root() != wt {
		t.Fatalf("root = %q", s.Root())
	}
	if got, err := s.CurrentBranch(ctx); err != nil || got != "feat" {
		t.Fatalf("branch = %q, %v", got, err)
	}
	if got, err := s.Head(ctx); err != nil || got == "" {
		t.Fatalf("head = %q, %v", got, err)
	}
	branches, err := s.Branches(ctx)
	if err != nil || len(branches) != 2 {
		t.Fatalf("branches = %+v, %v", branches, err)
	}
	st, err := s.Status(ctx)
	if err != nil || len(st.Staged) != 0 || len(st.Changes) != 1 || st.Changes[0].Path != "b.txt" {
		t.Fatalf("status = %+v, %v", st, err)
	}
}

func TestOpenLinkedWorktreeSeesItsBranch(t *testing.T) {
	_, wt := repoWithWorktree(t)
	assertSeesItsBranch(t, wt)
}

func TestOpenLinkedWorktreeWithWorktreeConfig(t *testing.T) {
	repo, wt := repoWithWorktree(t)
	gitIn(t, repo, "config", "core.repositoryformatversion", "1")
	gitIn(t, repo, "config", "extensions.worktreeConfig", "true")
	assertSeesItsBranch(t, wt)
}

func TestWorktreesListsMainFirst(t *testing.T) {
	repo, wt := repoWithWorktree(t)
	list, err := open(t, repo).Worktrees(context.Background())
	if err != nil || len(list) != 2 {
		t.Fatalf("list = %+v, %v", list, err)
	}
	if list[0].Path != repo || !list[0].Main || list[0].Branch != "main" {
		t.Fatalf("main = %+v", list[0])
	}
	if list[1].Path != wt || list[1].Main || list[1].Branch != "feat" || list[1].Head == "" {
		t.Fatalf("linked = %+v", list[1])
	}
}

func TestWorktreesDetachedHasNoBranch(t *testing.T) {
	repo, wt := repoWithWorktree(t)
	gitIn(t, wt, "switch", "--detach")
	list, err := open(t, repo).Worktrees(context.Background())
	if err != nil || list[1].Branch != "" || list[1].Head == "" {
		t.Fatalf("list = %+v, %v", list, err)
	}
}

func TestWorktreesLeavesOutADeletedFolder(t *testing.T) {
	repo, wt := repoWithWorktree(t)
	if err := os.RemoveAll(wt); err != nil {
		t.Fatal(err)
	}
	list, err := open(t, repo).Worktrees(context.Background())
	if err != nil || len(list) != 1 {
		t.Fatalf("list = %+v, %v", list, err)
	}
}

func TestAddWorktreeNewAndExistingBranch(t *testing.T) {
	repo, _ := repoWithWorktree(t)
	s, ctx := open(t, repo), context.Background()
	fresh := filepath.Join(filepath.Dir(repo), "repo.worktrees", "fresh")
	if err := s.AddWorktree(ctx, fresh, "new-branch", "main"); err != nil {
		t.Fatal(err)
	}
	if got := gitIn(t, fresh, "branch", "--show-current"); got != "new-branch" {
		t.Fatalf("branch = %q", got)
	}
	gitIn(t, repo, "branch", "existing")
	again := filepath.Join(filepath.Dir(repo), "repo.worktrees", "again")
	if err := s.AddWorktree(ctx, again, "existing", ""); err != nil {
		t.Fatal(err)
	}
	if got := gitIn(t, again, "branch", "--show-current"); got != "existing" {
		t.Fatalf("branch = %q", got)
	}
	if !s.HasBranch(ctx, "existing") || s.HasBranch(ctx, "nope") {
		t.Fatal("HasBranch")
	}
	if err := s.AddWorktree(ctx, filepath.Join(repo, "..", "bad"), "-oops", "main"); !errors.Is(err, gitsvc.ErrInvalidBranch) {
		t.Fatalf("bad branch = %v", err)
	}
}

// A task branch started from origin/main must not track main: its push would go there.
func TestAddWorktreeUpstream(t *testing.T) {
	_, a, _ := remoteAndClones(t)
	s, ctx := open(t, a), context.Background()
	if !s.HasRemoteBranch(ctx, "main") || s.HasRemoteBranch(ctx, "nope") {
		t.Fatal("HasRemoteBranch")
	}
	task := filepath.Join(a+".worktrees", "task")
	if err := s.AddWorktree(ctx, task, "task-1", "origin/main"); err != nil {
		t.Fatal(err)
	}
	if out, err := runGit(task, "rev-parse", "--abbrev-ref", "@{u}"); err == nil {
		t.Fatalf("task branch tracks %q", out)
	}
	gitIn(t, a, "push", "origin", "main:shared")
	gitIn(t, a, "fetch", "origin")
	shared := filepath.Join(a+".worktrees", "shared")
	if err := s.AddWorktree(ctx, shared, "shared", "origin/shared"); err != nil {
		t.Fatal(err)
	}
	if got := gitIn(t, shared, "rev-parse", "--abbrev-ref", "@{u}"); got != "origin/shared" {
		t.Fatalf("upstream = %q", got)
	}
}

func TestAddWorktreeAfterFolderDeleted(t *testing.T) {
	repo, wt := repoWithWorktree(t)
	if err := os.RemoveAll(wt); err != nil {
		t.Fatal(err)
	}
	if err := open(t, repo).AddWorktree(context.Background(), wt, "feat", ""); err != nil {
		t.Fatal(err)
	}
	if got := gitIn(t, wt, "branch", "--show-current"); got != "feat" {
		t.Fatalf("branch = %q", got)
	}
}

func TestAddWorktreeNeverForcesABranchInUse(t *testing.T) {
	repo, _ := repoWithWorktree(t)
	dest := filepath.Join(filepath.Dir(repo), "repo.worktrees", "dup")
	err := open(t, repo).AddWorktree(context.Background(), dest, "main", "")
	var ge *gitsvc.GitError
	if !errors.As(err, &ge) {
		t.Fatalf("err = %v", err)
	}
}

func TestRemoveWorktreeRefusesDirtyWithoutForce(t *testing.T) {
	repo, wt := repoWithWorktree(t)
	s, ctx := open(t, repo), context.Background()
	write(t, wt, "dirty.txt", "x\n")
	if err := s.RemoveWorktree(ctx, wt, false); err == nil {
		t.Fatal("removed a dirty worktree without force")
	}
	if _, err := os.Stat(wt); err != nil {
		t.Fatal("the failed remove touched the folder")
	}
	if err := s.RemoveWorktree(ctx, wt, true); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(wt); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("folder still there: %v", err)
	}
	if !s.HasBranch(ctx, "feat") {
		t.Fatal("removing the worktree deleted its branch")
	}
}

func TestChangesCountsBoth(t *testing.T) {
	_, a, _ := remoteAndClones(t)
	s, ctx := open(t, a), context.Background()
	wt := filepath.Join(a+".worktrees", "x")
	if err := s.AddWorktree(ctx, wt, "feat", "origin/main"); err != nil {
		t.Fatal(err)
	}
	inside := open(t, wt)
	if got, err := inside.Changes(ctx); err != nil || got != (gitsvc.WorktreeChanges{}) {
		t.Fatalf("clean = %+v, %v", got, err)
	}
	commitIn(t, wt, "c.txt", "c\n", "local only")
	write(t, wt, "d.txt", "d\n")
	if got, err := inside.Changes(ctx); err != nil || got != (gitsvc.WorktreeChanges{Uncommitted: 1, Unpushed: 1}) {
		t.Fatalf("changes = %+v, %v", got, err)
	}
}

func TestChangesCountsOnlyWhatTheBranchAdds(t *testing.T) {
	_, wt := repoWithWorktree(t) // no origin: all of main's history is on no remote
	inside, ctx := open(t, wt), context.Background()
	if got, err := inside.Changes(ctx); err != nil || got.Unpushed != 0 {
		t.Fatalf("fresh worktree = %+v, %v", got, err)
	}
	commitIn(t, wt, "c.txt", "c\n", "on feat")
	if got, err := inside.Changes(ctx); err != nil || got.Unpushed != 1 {
		t.Fatalf("after a commit = %+v, %v", got, err)
	}
}

func TestChangesCountsIgnoredFiles(t *testing.T) {
	repo, wt := repoWithWorktree(t)
	_ = repo
	commitIn(t, wt, ".gitignore", ".env\nnode_modules/\n", "ignore")
	write(t, wt, ".env", "SECRET=1\n")
	if err := os.MkdirAll(filepath.Join(wt, "node_modules", "x"), 0o755); err != nil {
		t.Fatal(err)
	}
	write(t, filepath.Join(wt, "node_modules", "x"), "i.js", "1\n")
	got, err := open(t, wt).Changes(context.Background())
	if err != nil || got.Ignored != 2 || got.Uncommitted != 0 {
		t.Fatalf("changes = %+v, %v", got, err)
	}
}

func TestTreeRefreshesAfterAddInWorktree(t *testing.T) {
	_, wt := repoWithWorktree(t)
	ctx := context.Background()
	if err := os.MkdirAll(filepath.Join(wt, "sub"), 0o755); err != nil {
		t.Fatal(err)
	}
	s, err := gitsvc.Open(ctx, wt, gitsvc.Options{CacheTTL: time.Hour})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.Tree(ctx, ""); err != nil {
		t.Fatal(err)
	}
	// Only the index tells: the root folder's mtime does not change for a nested file.
	time.Sleep(20 * time.Millisecond)
	write(t, filepath.Join(wt, "sub"), "n.txt", "n\n")
	gitIn(t, wt, "add", "-A")
	tree, err := s.Tree(ctx, "")
	if err != nil {
		t.Fatal(err)
	}
	if !slices.ContainsFunc(filePaths(tree), func(p string) bool { return strings.HasSuffix(p, "n.txt") }) {
		t.Fatalf("stale tree: %v", filePaths(tree))
	}
}
