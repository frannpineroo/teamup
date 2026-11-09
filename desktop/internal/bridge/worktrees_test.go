//go:build !windows

package bridge_test

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/frannpineroo/teamup/desktop/internal/bridge"
	"github.com/frannpineroo/teamup/desktop/internal/termsvc"
)

func createWorktree(t *testing.T, b *bridge.Bridge, name, branch, base, taskID string) bridge.WorktreeDTO {
	t.Helper()
	w, err := b.WorktreeCreate(createInput(name, branch, base, taskID))
	if err != nil {
		t.Fatalf("create %q: %v", name, err)
	}
	return w
}

func createInput(name, branch, base, taskID string) string {
	body, _ := json.Marshal(map[string]string{"name": name, "branch": branch, "base": base, "taskId": taskID})
	return string(body)
}

func TestWorktreeListWithoutACloneIsEmpty(t *testing.T) {
	b := gitBridge(t)
	list, err := b.WorktreeList()
	if err != nil || list == nil || len(list) != 0 {
		t.Fatalf("list = %#v, %v", list, err)
	}
	_, err = b.WorktreeCreate(createInput("x", "x", "", ""))
	assertCode(t, err, "not_linked")
}

func TestWorktreeListStartsWithTheMainOne(t *testing.T) {
	b, mine, _ := linkedClone(t)
	list, err := b.WorktreeList()
	if err != nil || len(list) != 1 {
		t.Fatalf("list = %+v, %v", list, err)
	}
	root, _ := filepath.EvalSymlinks(mine)
	if m := list[0]; !m.Main || m.Path != root || m.Name != "main" || m.Branch != "main" || m.Head == "" {
		t.Fatalf("main = %+v", m)
	}
}

func TestWorktreeCreateNewBranchStartsFromOriginDefault(t *testing.T) {
	b, mine, _ := linkedClone(t)
	sh(t, mine, "switch", "-c", "elsewhere")
	if err := os.WriteFile(filepath.Join(mine, "local.txt"), []byte("x\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	sh(t, mine, "add", "-A")
	sh(t, mine, "commit", "-m", "only on elsewhere")
	w := createWorktree(t, b, "task-1", "task-1", "", "task-1")
	root, _ := filepath.EvalSymlinks(mine)
	if w.Path != root+".worktrees/task-1" || w.Name != "task-1" || w.Branch != "task-1" || w.TaskID != "task-1" || w.Main {
		t.Fatalf("worktree = %+v", w)
	}
	if got, want := sh(t, w.Path, "rev-parse", "HEAD"), sh(t, mine, "rev-parse", "origin/main"); got != want {
		t.Fatalf("started at %s, origin/main is %s", got, want)
	}
	if _, err := os.Stat(filepath.Join(w.Path, "local.txt")); err == nil {
		t.Fatal("started from what the primary has checked out")
	}
	if got := sh(t, mine, "branch", "--show-current"); got != "elsewhere" {
		t.Fatalf("the primary moved to %q", got)
	}
}

func TestWorktreeCreateWithoutOriginUsesLocalDefault(t *testing.T) {
	isolateGit(t)
	b := gitBridge(t)
	dir := t.TempDir()
	sh(t, dir, "init", "-b", "main")
	sh(t, dir, "commit", "--allow-empty", "-m", "first")
	sh(t, dir, "switch", "-c", "other")
	sh(t, dir, "commit", "--allow-empty", "-m", "second")
	if _, err := b.OpenWorkspace(dir); err != nil {
		t.Fatal(err)
	}
	w := createWorktree(t, b, "n", "n", "", "")
	if got, want := sh(t, w.Path, "rev-parse", "HEAD"), sh(t, dir, "rev-parse", "main"); got != want {
		t.Fatalf("started at %s, main is %s", got, want)
	}
}

func TestWorktreeCreateSharedBranchUsesRemote(t *testing.T) {
	b, _, mate := linkedClone(t)
	sh(t, mate, "switch", "-c", "task-42")
	sh(t, mate, "commit", "--allow-empty", "-m", "theirs")
	sh(t, mate, "push", "-u", "origin", "task-42")
	w := createWorktree(t, b, "task-42", "task-42", "", "task-42")
	if got, want := sh(t, w.Path, "rev-parse", "HEAD"), sh(t, mate, "rev-parse", "HEAD"); got != want {
		t.Fatalf("started at %s, their branch is %s", got, want)
	}
	if got := sh(t, w.Path, "rev-parse", "--abbrev-ref", "@{u}"); got != "origin/task-42" {
		t.Fatalf("upstream = %q", got)
	}
}

func TestWorktreeCreateExistingLocalBranch(t *testing.T) {
	b, mine, _ := linkedClone(t)
	sh(t, mine, "branch", "kept")
	if w := createWorktree(t, b, "kept", "kept", "", ""); w.Branch != "kept" {
		t.Fatalf("worktree = %+v", w)
	}
}

func TestWorktreeCreateFromAChosenBase(t *testing.T) {
	b, mine, _ := linkedClone(t)
	sh(t, mine, "switch", "-c", "base")
	sh(t, mine, "commit", "--allow-empty", "-m", "on base")
	w := createWorktree(t, b, "from-base", "from-base", "base", "")
	if got, want := sh(t, w.Path, "rev-parse", "HEAD"), sh(t, mine, "rev-parse", "base"); got != want {
		t.Fatalf("started at %s, base is %s", got, want)
	}
}

func TestWorktreeCreateSlugs(t *testing.T) {
	b, mine, _ := linkedClone(t)
	root, _ := filepath.EvalSymlinks(mine)
	inside := root + ".worktrees/"
	for i, c := range []struct{ name, folder string }{
		{"../x", "x"},
		{"Login!", "login"},
		{"login", "login-2"},
		{"!!!", "worktree"},
	} {
		w := createWorktree(t, b, c.name, fmt.Sprintf("b-%d", i), "", "")
		if w.Path != inside+c.folder || w.Name != c.name {
			t.Errorf("%q: %+v", c.name, w)
		}
	}
}

func TestWorktreeCreateRejectsBadInput(t *testing.T) {
	b, _, _ := linkedClone(t)
	for _, input := range []string{"not json", createInput("", "b", "", ""), createInput("n", "", "", ""), createInput("n", "b", "", "../evil")} {
		_, err := b.WorktreeCreate(input)
		assertCode(t, err, "bad_request")
	}
	_, err := b.WorktreeCreate(createInput("n", "-oops", "", ""))
	assertCode(t, err, "invalid_branch")
}

func TestWorktreeCreateUnwritableParent(t *testing.T) {
	b, mine, _ := linkedClone(t)
	parent := filepath.Dir(mine)
	if err := os.Chmod(parent, 0o500); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(parent, 0o700) })
	_, err := b.WorktreeCreate(createInput("n", "n", "", ""))
	assertCode(t, err, "worktree_failed")
	var e *bridge.Error
	if !asError(err, &e) || e.Message == "" || strings.Contains(e.Message, "internal") {
		t.Fatalf("message = %v", err)
	}
}

func TestWorktreeBranchInUseIsAnError(t *testing.T) {
	b, _, _ := linkedClone(t)
	_, err := b.WorktreeCreate(createInput("dup", "main", "", ""))
	assertCode(t, err, "worktree_failed")
}

func TestWorktreeListReconciles(t *testing.T) {
	b, mine, _ := linkedClone(t)
	gone := createWorktree(t, b, "gone", "gone", "", "task-1")
	root, _ := filepath.EvalSymlinks(mine)
	outside := filepath.Join(filepath.Dir(root), "made-by-hand")
	sh(t, mine, "worktree", "add", "-b", "hand", outside)
	if err := os.RemoveAll(gone.Path); err != nil {
		t.Fatal(err)
	}
	list, err := b.WorktreeList()
	if err != nil || len(list) != 2 {
		t.Fatalf("list = %+v, %v", list, err)
	}
	if h := list[1]; h.Name != "made-by-hand" || h.Branch != "hand" || h.TaskID != "" || h.Main {
		t.Fatalf("external = %+v", h)
	}
	// Its row went with the folder: the same name starts clean, with no task.
	again := createWorktree(t, b, "gone", "gone", "", "")
	if again.Path != gone.Path || again.TaskID != "" {
		t.Fatalf("again = %+v", again)
	}
}

func TestWorktreeRenameAndLink(t *testing.T) {
	b, _, _ := linkedClone(t)
	w := createWorktree(t, b, "first", "first-branch", "", "")
	if err := b.WorktreeRename(w.Path, "  Second  "); err != nil {
		t.Fatal(err)
	}
	if err := b.WorktreeLink(w.Path, "task-9"); err != nil {
		t.Fatal(err)
	}
	list, _ := b.WorktreeList()
	if got := list[1]; got.Name != "Second" || got.Branch != "first-branch" || got.TaskID != "task-9" {
		t.Fatalf("worktree = %+v", got)
	}
	assertCode(t, b.WorktreeRename(w.Path, "  "), "bad_request")
	assertCode(t, b.WorktreeLink(w.Path, "../evil"), "bad_request")
	assertCode(t, b.WorktreeRename("/nope", "x"), "bad_request")
}

func TestWorktreeRenameAWorktreeMadeOutsideTeamup(t *testing.T) {
	b, mine, _ := linkedClone(t)
	root, _ := filepath.EvalSymlinks(mine)
	outside := filepath.Join(filepath.Dir(root), "by-hand")
	sh(t, mine, "worktree", "add", "-b", "hand", outside)
	if err := b.WorktreeRename(outside, "Named"); err != nil {
		t.Fatal(err)
	}
	if list, _ := b.WorktreeList(); list[1].Name != "Named" {
		t.Fatalf("list = %+v", list)
	}
}

func TestWorktreeMainCannotBeRenamedLinkedOrRemoved(t *testing.T) {
	b, mine, _ := linkedClone(t)
	root, _ := filepath.EvalSymlinks(mine)
	assertCode(t, b.WorktreeRename(root, "x"), "bad_request")
	assertCode(t, b.WorktreeLink(root, "task-1"), "bad_request")
	assertCode(t, b.WorktreeRemove(root, true, 0), "bad_request")
}

func TestWorktreeRemoveDirtyNeedsForce(t *testing.T) {
	b, mine, _ := linkedClone(t)
	w := createWorktree(t, b, "d", "d", "", "")
	sh(t, w.Path, "commit", "--allow-empty", "-m", "unpushed")
	if err := os.WriteFile(filepath.Join(w.Path, "dirty.txt"), []byte("x\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	changes, err := b.WorktreeChanges(w.Path)
	if err != nil || changes.Uncommitted != 1 || changes.Unpushed != 1 {
		t.Fatalf("changes = %+v, %v", changes, err)
	}
	assertCode(t, b.WorktreeRemove(w.Path, false, 0), "worktree_failed")
	if list, _ := b.WorktreeList(); len(list) != 2 {
		t.Fatalf("list = %+v", list)
	}
	if err := b.WorktreeRemove(w.Path, true, 1); err != nil {
		t.Fatal(err)
	}
	if list, _ := b.WorktreeList(); len(list) != 1 {
		t.Fatalf("list = %+v", list)
	}
	if got := sh(t, mine, "branch", "--list", "d"); got == "" {
		t.Fatal("removing the worktree deleted its branch")
	}
	assertCode(t, b.WorktreeRemove(w.Path, true, 0), "bad_request")
	_, err = b.WorktreeChanges("/nope")
	assertCode(t, err, "bad_request")
}

func asError(err error, target **bridge.Error) bool {
	e, ok := err.(*bridge.Error)
	*target = e
	return ok
}

// worktreeTerminals is a linked clone whose terminals run a plain interactive sh.
func worktreeTerminals(t *testing.T) (*bridge.Bridge, *capture, string) {
	t.Helper()
	b, mine, _ := linkedClone(t)
	em := &capture{data: map[string][]byte{}}
	tsh := filepath.Join(t.TempDir(), "testsh")
	if err := os.WriteFile(tsh, []byte("#!/bin/sh\nPATH=/usr/bin:/bin; export PATH\nexec /bin/sh -i\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	b.Terminals = termsvc.New(em, termsvc.Options{Shell: tsh})
	t.Cleanup(b.Terminals.CloseAll)
	root, _ := filepath.EvalSymlinks(mine)
	return b, em, root
}

func TestTerminalOpenInAWorktree(t *testing.T) {
	b, em, root := worktreeTerminals(t)
	w := createWorktree(t, b, "n", "n", "", "")
	info, err := b.TerminalOpen("ws", "", "", 0, "", 80, 24, w.Path)
	if err != nil || info.Worktree != w.Path {
		t.Fatalf("info = %+v, %v", info, err)
	}
	b.TerminalWrite(info.ID, "pwd\r")
	waitFor(t, "pwd", func() bool { return strings.Contains(em.text(info.ID), w.Path) })
	main, err := b.TerminalOpen("ws", "", "", 0, "", 80, 24, "")
	if err != nil || main.Worktree != root {
		t.Fatalf("main = %+v, %v", main, err)
	}
	found := 0
	for _, tab := range b.TerminalList() {
		if tab.ID == info.ID && tab.Worktree == w.Path || tab.ID == main.ID && tab.Worktree == root {
			found++
		}
	}
	if found != 2 {
		t.Fatalf("list = %+v", b.TerminalList())
	}
}

func TestTerminalOpenWithoutACloneHasNoWorktree(t *testing.T) {
	b, _ := terminalBridge(t)
	info, err := b.TerminalOpen("ws", "", "", 0, "", 80, 24, "")
	if err != nil || info.Worktree != "" {
		t.Fatalf("info = %+v, %v", info, err)
	}
}

func TestTerminalOpenRefusesAFolderOutsideTheList(t *testing.T) {
	b, _, _ := worktreeTerminals(t)
	_, err := b.TerminalOpen("ws", "", "", 0, "", 80, 24, t.TempDir())
	assertCode(t, err, "bad_request")
}

func TestTerminalOpenInARemovedWorktree(t *testing.T) {
	b, _, _ := worktreeTerminals(t)
	w := createWorktree(t, b, "n", "n", "", "")
	if err := os.RemoveAll(w.Path); err != nil {
		t.Fatal(err)
	}
	_, err := b.TerminalOpen("ws", "", "", 0, "", 80, 24, w.Path)
	assertCode(t, err, "bad_request")
}

func TestWorktreeSelectMovesGitToThatWorktree(t *testing.T) {
	b, mine, _ := linkedClone(t)
	w := createWorktree(t, b, "n", "n", "", "")
	if err := os.WriteFile(filepath.Join(w.Path, "only-here.txt"), []byte("x\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := b.WorktreeSelect("ws", w.Path); err != nil {
		t.Fatal(err)
	}
	f, err := b.WorkspaceFolder()
	if err != nil || f.Branch != "n" || f.Path != w.Path {
		t.Fatalf("folder = %+v, %v", f, err)
	}
	status, err := b.GitStatus()
	if err != nil || !strings.Contains(string(status), "only-here.txt") {
		t.Fatalf("status = %s, %v", status, err)
	}
	sh(t, mine, "branch", "other")
	if _, err := b.GitCheckout("other"); err != nil {
		t.Fatal(err)
	}
	if got := sh(t, mine, "branch", "--show-current"); got != "main" {
		t.Fatalf("the primary moved to %q", got)
	}
	if got := sh(t, w.Path, "branch", "--show-current"); got != "other" {
		t.Fatalf("the worktree is on %q", got)
	}
	if err := b.WorktreeSelect("ws", ""); err != nil {
		t.Fatal(err)
	}
	if f, _ := b.WorkspaceFolder(); f.Branch != "main" {
		t.Fatalf("back on the primary = %+v", f)
	}
	assertCode(t, b.WorktreeSelect("ws", t.TempDir()), "bad_request")
}

func TestSelectedWorktreeRemovedFallsBackToMain(t *testing.T) {
	b, mine, _ := linkedClone(t)
	w := createWorktree(t, b, "n", "n", "", "")
	if err := b.WorktreeSelect("ws", w.Path); err != nil {
		t.Fatal(err)
	}
	if err := b.WorktreeRemove(w.Path, false, 0); err != nil {
		t.Fatal(err)
	}
	root, _ := filepath.EvalSymlinks(mine)
	if f, err := b.WorkspaceFolder(); err != nil || f.State != "linked" || f.Path != root || f.Branch != "main" {
		t.Fatalf("folder = %+v, %v", f, err)
	}
}

func TestSelectedWorktreeDoesNotReplaceTheLink(t *testing.T) {
	b, mine, _ := linkedClone(t)
	w := createWorktree(t, b, "n", "n", "", "")
	if err := b.WorktreeSelect("ws", w.Path); err != nil {
		t.Fatal(err)
	}
	root, _ := filepath.EvalSymlinks(mine)
	list, err := b.WorktreeList()
	if err != nil || len(list) != 2 || list[0].Path != root {
		t.Fatalf("list = %+v, %v", list, err)
	}
	info, err := b.RecentWorkspaces()
	if err != nil {
		t.Fatal(err)
	}
	for _, r := range info {
		if strings.Contains(r.LocalPath, ".worktrees") {
			t.Fatalf("recent points at the worktree: %+v", r)
		}
	}
}

func TestScanPushesSeesPushFromWorktree(t *testing.T) {
	b, srv, _ := linkedCloneWithServer(t)
	_ = b.Resume("ws", 0)
	if _, err := b.GitStatus(); err != nil { // baseline
		t.Fatal(err)
	}
	w := createWorktree(t, b, "n", "n", "", "")
	commitAndPush(t, w.Path, "from-worktree.txt", "-u", "origin", "n")
	if err := b.WorktreeSelect("ws", w.Path); err != nil {
		t.Fatal(err)
	}
	if _, err := b.GitStatus(); err != nil {
		t.Fatal(err)
	}
	waitPushes(t, srv.AcceptedIDs, 1)
}

func TestWorktreeRemoveRefusesChangesNobodySaw(t *testing.T) {
	b, _, _ := linkedClone(t)
	w := createWorktree(t, b, "n", "n", "", "")
	if err := os.WriteFile(filepath.Join(w.Path, "seen.txt"), []byte("x\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	changes, err := b.WorktreeChanges(w.Path)
	if err != nil || changes.Uncommitted != 1 {
		t.Fatalf("changes = %+v, %v", changes, err)
	}
	// The agent writes one more while the dialog is up.
	if err := os.WriteFile(filepath.Join(w.Path, "unseen.txt"), []byte("x\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	assertCode(t, b.WorktreeRemove(w.Path, true, changes.Uncommitted), "worktree_changed")
	if _, err := os.Stat(filepath.Join(w.Path, "unseen.txt")); err != nil {
		t.Fatal("the unseen file was deleted")
	}
	if err := b.WorktreeRemove(w.Path, true, 2); err != nil {
		t.Fatal(err)
	}
}

func TestWorktreeRemoveEndsItsTerminalsFirst(t *testing.T) {
	b, em, root := worktreeTerminals(t)
	w := createWorktree(t, b, "n", "n", "", "")
	inside, err := b.TerminalOpen("ws", "", "", 0, "", 80, 24, w.Path)
	if err != nil {
		t.Fatal(err)
	}
	other, err := b.TerminalOpen("ws", "", "", 0, "", 80, 24, "")
	if err != nil {
		t.Fatal(err)
	}
	b.TerminalWrite(inside.ID, "sleep 30\r")
	waitFor(t, "the program to start", func() bool { return strings.Contains(em.text(inside.ID), "sleep 30") })
	if err := b.WorktreeRemove(w.Path, false, 0); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(w.Path); !os.IsNotExist(err) {
		t.Fatalf("folder: %v", err)
	}
	for _, tab := range b.TerminalList() {
		if tab.ID == inside.ID && tab.Active {
			t.Fatalf("still running: %+v", tab)
		}
		if tab.ID == other.ID && tab.Worktree != root {
			t.Fatalf("other tab: %+v", tab)
		}
	}
	found := false
	for _, tab := range b.TerminalList() {
		found = found || tab.ID == other.ID
	}
	if !found {
		t.Fatal("closed the terminal of another worktree")
	}
}

func TestWorktreeListOnARepositoryThatCannotOpenIsAnError(t *testing.T) {
	b, mine, _ := linkedClone(t)
	sh(t, mine, "config", "core.repositoryformatversion", "1")
	sh(t, mine, "config", "extensions.somethingnew", "true")
	_, err := b.WorktreeList()
	assertCode(t, err, "worktree_failed")
}

func TestWorktreeListWithTheFolderGoneIsEmpty(t *testing.T) {
	b, mine, _ := linkedClone(t)
	if err := os.RemoveAll(mine); err != nil {
		t.Fatal(err)
	}
	list, err := b.WorktreeList()
	if err != nil || len(list) != 0 {
		t.Fatalf("list = %+v, %v", list, err)
	}
}

func TestSelectedWorktreeSurvivesSwitchingProjects(t *testing.T) {
	b, _, _ := linkedClone(t)
	w := createWorktree(t, b, "a", "a", "", "")
	if err := b.WorktreeSelect("ws", w.Path); err != nil {
		t.Fatal(err)
	}
	other := initRepo(t, t.TempDir())
	if _, err := b.LinkWorkspace("other", other); err != nil {
		t.Fatal(err)
	}
	if _, err := b.Snapshot("other"); err != nil {
		t.Fatal(err)
	}
	if _, err := b.Snapshot("ws"); err != nil {
		t.Fatal(err)
	}
	f, err := b.WorkspaceFolder()
	if err != nil || f.Path != w.Path {
		t.Fatalf("folder = %+v, %v", f, err)
	}
}

func TestSelectBeforeSnapshot(t *testing.T) {
	b, _, _ := linkedClone(t)
	w := createWorktree(t, b, "a", "a", "", "")
	if _, err := b.Snapshot("other"); err != nil {
		t.Fatal(err)
	}
	if err := b.WorktreeSelect("ws", w.Path); err != nil {
		t.Fatal(err)
	}
	if _, err := b.Snapshot("ws"); err != nil {
		t.Fatal(err)
	}
	f, err := b.WorkspaceFolder()
	if err != nil || f.Path != w.Path {
		t.Fatalf("folder = %+v, %v", f, err)
	}
	assertCode(t, b.WorktreeSelect("other", w.Path), "bad_request")
}
