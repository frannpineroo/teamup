package bridge

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/frannpineroo/teamup/desktop/internal/gitsvc"
	"github.com/frannpineroo/teamup/desktop/internal/localstore"
)

// WorktreeDTO is a worktree of the active workspace's clone on this device. Branch is empty
// on a detached HEAD.
type WorktreeDTO struct {
	Path   string `json:"path"`
	Name   string `json:"name"`
	Branch string `json:"branch"`
	Head   string `json:"head"`
	TaskID string `json:"taskId,omitempty"`
	Main   bool   `json:"main"`
}

var errNoWorktree = &Error{Code: "bad_request", Message: "that worktree does not exist"}

// worktreeError keeps git's own message, which says why a worktree could not be made or
// removed; the other codes stay as gitError gives them.
func worktreeError(err error) error {
	var ge *gitsvc.GitError
	if errors.As(err, &ge) && ge.Kind == nil {
		return &Error{Code: "worktree_failed", Message: ge.Message}
	}
	return gitError(err)
}

// clone opens the active workspace's clone itself, whichever worktree is the git context.
func (b *Bridge) clone(ctx context.Context) (workspaceID, root string, svc *gitsvc.Service, err error) {
	return b.cloneFor(ctx, b.activeID())
}

func (b *Bridge) cloneFor(ctx context.Context, workspaceID string) (string, string, *gitsvc.Service, error) {
	if workspaceID == "" {
		return "", "", nil, errNotLinked
	}
	root, ok, err := b.store.WorkspaceFolder(ctx, workspaceID)
	if err != nil {
		return "", "", nil, toError(err)
	}
	if !ok {
		return "", "", nil, errNotLinked
	}
	if _, err := os.Stat(root); err != nil {
		return "", "", nil, errNotLinked
	}
	// A clone that exists and cannot be read is not "no clone": treating it so would open an
	// agent in it, with no worktree.
	svc, err := gitsvc.Open(ctx, root, gitsvc.Options{})
	if err != nil {
		return "", "", nil, &Error{Code: "worktree_failed", Message: "could not read the repository"}
	}
	return workspaceID, svc.Root(), svc, nil
}

// worktrees is `git worktree list` with what SQLite adds. A row whose folder is gone is
// dropped, and a worktree made outside teamup shows as loose, named after its folder.
func (b *Bridge) worktrees(ctx context.Context, workspaceID string, svc *gitsvc.Service) ([]WorktreeDTO, error) {
	list, err := svc.Worktrees(ctx)
	if err != nil {
		return nil, gitError(err)
	}
	rows, err := b.store.LocalWorktrees(ctx, workspaceID)
	if err != nil {
		return nil, toError(err)
	}
	byPath := make(map[string]localstore.LocalWorktree, len(rows))
	for _, row := range rows {
		byPath[row.Path] = row
	}
	out := make([]WorktreeDTO, 0, len(list))
	for _, w := range list {
		dto := WorktreeDTO{Path: w.Path, Branch: w.Branch, Head: w.Head, Main: w.Main, Name: filepath.Base(w.Path)}
		if w.Main {
			dto.Name = w.Branch
			if dto.Name == "" {
				dto.Name = "main"
			}
		} else if row, ok := byPath[w.Path]; ok {
			dto.Name, dto.TaskID = row.Name, row.TaskID
		}
		delete(byPath, w.Path)
		out = append(out, dto)
	}
	for path := range byPath {
		if err := b.store.DeleteLocalWorktree(ctx, workspaceID, path); err != nil {
			return nil, toError(err)
		}
	}
	return out, nil
}

// WorktreeList returns the clone's worktrees, the main one first; none without a clone.
func (b *Bridge) WorktreeList() ([]WorktreeDTO, error) {
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	id, _, svc, err := b.clone(ctx)
	if errors.Is(err, errNotLinked) {
		return []WorktreeDTO{}, nil
	}
	if err != nil {
		return nil, err
	}
	return b.worktrees(ctx, id, svc)
}

// WorktreeCreate adds a worktree. inputJSON is {name, branch, base?, taskId?}. See
// worktreeStart for where a new branch starts.
func (b *Bridge) WorktreeCreate(inputJSON string) (WorktreeDTO, error) {
	var input struct {
		Name   string `json:"name"`
		Branch string `json:"branch"`
		Base   string `json:"base"`
		TaskID string `json:"taskId"`
	}
	if err := json.Unmarshal([]byte(inputJSON), &input); err != nil {
		return WorktreeDTO{}, &Error{Code: "bad_request", Message: "worktree must be a JSON object"}
	}
	input.Name = strings.TrimSpace(input.Name)
	if input.Name == "" || strings.TrimSpace(input.Branch) == "" {
		return WorktreeDTO{}, &Error{Code: "bad_request", Message: "a worktree needs a name and a branch"}
	}
	if input.TaskID != "" && !safeTaskID.MatchString(input.TaskID) {
		return WorktreeDTO{}, &Error{Code: "bad_request", Message: "invalid task id"}
	}
	ctx, cancel := context.WithTimeout(context.Background(), gitWriteTimeout)
	defer cancel()
	id, root, svc, err := b.clone(ctx)
	if err != nil {
		return WorktreeDTO{}, err
	}
	_ = svc.Fetch(ctx) // without network, what is known locally will do
	path := freeWorktreePath(root, input.Name)
	if err := svc.AddWorktree(ctx, path, input.Branch, worktreeStart(ctx, svc, input.Branch, input.Base)); err != nil {
		return WorktreeDTO{}, worktreeError(err)
	}
	row := localstore.LocalWorktree{WorkspaceID: id, Path: path, Name: input.Name, TaskID: input.TaskID, CreatedAt: time.Now()}
	if err := b.store.SaveLocalWorktree(ctx, row); err != nil {
		return WorktreeDTO{}, toError(err)
	}
	list, err := b.worktrees(ctx, id, svc)
	if err != nil {
		return WorktreeDTO{}, err
	}
	for _, w := range list {
		if w.Path == path {
			return w, nil
		}
	}
	return WorktreeDTO{}, errNoWorktree
}

// worktreeStart is what AddWorktree starts branch from; empty when the branch exists. The
// branch on origin comes first, so two people on one task share it. A new branch starts from
// the chosen base, else origin's default, else the local default, and never from whatever the
// clone has checked out unless the repository has nothing else.
func worktreeStart(ctx context.Context, svc *gitsvc.Service, branch, base string) string {
	switch {
	case svc.HasBranch(ctx, branch):
		return ""
	case svc.HasRemoteBranch(ctx, branch):
		return "origin/" + branch
	case base != "":
		return base
	}
	if def, _ := svc.DefaultBase(ctx); def != "" {
		return "origin/" + def
	}
	for _, def := range []string{"main", "master"} {
		if svc.HasBranch(ctx, def) {
			return def
		}
	}
	return "HEAD"
}

var notSlug = regexp.MustCompile(`[^a-z0-9._-]+`)

// freeWorktreePath is <parent>/<repo>.worktrees/<slug of name>, with -2, -3… when taken. The
// slug has no separators and no leading dots, so a name cannot leave that folder.
func freeWorktreePath(root, name string) string {
	slug := strings.Trim(notSlug.ReplaceAllString(strings.ToLower(name), "-"), ".-")
	if slug == "" {
		slug = "worktree"
	}
	dir := root + ".worktrees"
	path := filepath.Join(dir, slug)
	for i := 2; ; i++ {
		if _, err := os.Lstat(path); err != nil {
			return path
		}
		path = filepath.Join(dir, slug+"-"+strconv.Itoa(i))
	}
}

// linkedWorktree finds path among the clone's worktrees, other than the main one.
func (b *Bridge) linkedWorktree(ctx context.Context, path string) (string, *gitsvc.Service, WorktreeDTO, error) {
	id, _, svc, err := b.clone(ctx)
	if err != nil {
		return "", nil, WorktreeDTO{}, err
	}
	list, err := b.worktrees(ctx, id, svc)
	if err != nil {
		return "", nil, WorktreeDTO{}, err
	}
	for _, w := range list {
		if w.Path == path && !w.Main {
			return id, svc, w, nil
		}
	}
	return "", nil, WorktreeDTO{}, errNoWorktree
}

func (b *Bridge) saveWorktree(ctx context.Context, id string, w WorktreeDTO) error {
	row := localstore.LocalWorktree{WorkspaceID: id, Path: w.Path, Name: w.Name, TaskID: w.TaskID, CreatedAt: time.Now()}
	return toError(b.store.SaveLocalWorktree(ctx, row))
}

func (b *Bridge) isWorktree(ctx context.Context, workspaceID, path string) bool {
	id, _, svc, err := b.cloneFor(ctx, workspaceID)
	if err != nil {
		return false
	}
	list, err := b.worktrees(ctx, id, svc)
	if err != nil {
		return false
	}
	return slices.ContainsFunc(list, func(w WorktreeDTO) bool { return w.Path == path })
}

// WorktreeSelect makes path the git context: every Git* call and WorkspaceFolder read that
// worktree until another is selected. Empty is the clone itself.
func (b *Bridge) WorktreeSelect(workspaceID, path string) error {
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	if path != "" && !b.isWorktree(ctx, workspaceID, path) {
		return errNoWorktree
	}
	b.gitMu.Lock()
	defer b.gitMu.Unlock()
	if b.selected == nil {
		b.selected = map[string]string{}
	}
	b.selected[workspaceID] = path
	return nil
}

// WorktreeRename changes the name shown, never the branch.
func (b *Bridge) WorktreeRename(path, name string) error {
	name = strings.TrimSpace(name)
	if name == "" {
		return &Error{Code: "bad_request", Message: "a worktree needs a name"}
	}
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	id, _, w, err := b.linkedWorktree(ctx, path)
	if err != nil {
		return err
	}
	w.Name = name
	return b.saveWorktree(ctx, id, w)
}

// WorktreeLink ties a worktree to a task; its branch stays as it is.
func (b *Bridge) WorktreeLink(path, taskID string) error {
	if !safeTaskID.MatchString(taskID) {
		return &Error{Code: "bad_request", Message: "invalid task id"}
	}
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	id, _, w, err := b.linkedWorktree(ctx, path)
	if err != nil {
		return err
	}
	w.TaskID = taskID
	return b.saveWorktree(ctx, id, w)
}

// WorktreeChanges says what removing the worktree would lose.
func (b *Bridge) WorktreeChanges(path string) (gitsvc.WorktreeChanges, error) {
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	if _, _, _, err := b.linkedWorktree(ctx, path); err != nil {
		return gitsvc.WorktreeChanges{}, err
	}
	inside, err := gitsvc.Open(ctx, path, gitsvc.Options{})
	if err != nil {
		return gitsvc.WorktreeChanges{}, gitError(err)
	}
	changes, err := inside.Changes(ctx)
	if err != nil {
		return gitsvc.WorktreeChanges{}, worktreeError(err)
	}
	return changes, nil
}

// WorktreeRemove ends the worktree's terminals and waits for them, so nothing is left writing,
// then deletes its folder and keeps its branch. Without force git refuses a worktree with
// changes. With force, seen is how many uncommitted changes the user was shown: if there are
// more now, nothing is deleted and the answer is worktree_changed.
func (b *Bridge) WorktreeRemove(path string, force bool, seen int) error {
	ctx, cancel := context.WithTimeout(context.Background(), gitWriteTimeout)
	defer cancel()
	id, svc, _, err := b.linkedWorktree(ctx, path)
	if err != nil {
		return err
	}
	b.Terminals.CloseWorktree(path)
	if force {
		inside, err := gitsvc.Open(ctx, path, gitsvc.Options{})
		if err != nil {
			return gitError(err)
		}
		changes, err := inside.Changes(ctx)
		if err != nil {
			return worktreeError(err)
		}
		if changes.Uncommitted > seen {
			return &Error{Code: "worktree_changed", Message: "there are new changes in this worktree"}
		}
	}
	if err := svc.RemoveWorktree(ctx, path, force); err != nil {
		return worktreeError(err)
	}
	return toError(b.store.DeleteLocalWorktree(ctx, id, path))
}
