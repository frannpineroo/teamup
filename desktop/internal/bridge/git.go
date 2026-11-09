package bridge

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"time"

	"github.com/frannpineroo/teamup/desktop/internal/gitsvc"
)

const cloneTimeout = 15 * time.Minute

// Folder is the answer to WorkspaceFolder: where this device's clone of the active
// workspace lives, and whether it is still there.
type Folder struct {
	Path   string `json:"path"`
	State  string `json:"state"` // none | linked | missing
	Branch string `json:"branch"`
}

var errNotLinked = &Error{Code: "not_linked", Message: "no folder is linked to this workspace"}

func (b *Bridge) setActive(workspaceID string) {
	b.gitMu.Lock()
	defer b.gitMu.Unlock()
	if b.active != workspaceID {
		b.active, b.git, b.gitFor = workspaceID, nil, ""
	}
}

func (b *Bridge) activeID() string {
	b.gitMu.Lock()
	defer b.gitMu.Unlock()
	return b.active
}

// linked opens (or reuses) the git context: the worktree selected with WorktreeSelect while
// its folder exists, else the active workspace's clone. svc is nil unless the folder is linked
// and still a repository.
func (b *Bridge) linked(ctx context.Context) (Folder, *gitsvc.Service, error) {
	return b.linkedFor(ctx, b.activeID())
}

func (b *Bridge) linkedFor(ctx context.Context, id string) (Folder, *gitsvc.Service, error) {
	if id == "" {
		return Folder{State: "none"}, nil, nil
	}
	path, ok, err := b.store.WorkspaceFolder(ctx, id)
	if err != nil {
		return Folder{}, nil, err
	}
	if !ok {
		return Folder{State: "none"}, nil, nil
	}
	if _, err := os.Stat(path); err != nil {
		return Folder{Path: path, State: "missing"}, nil, nil
	}
	b.gitMu.Lock()
	if b.selected[id] != "" {
		if _, err := os.Stat(b.selected[id]); err == nil {
			path = b.selected[id]
		} else {
			delete(b.selected, id)
		}
	}
	svc := b.git
	if b.gitFor != path {
		svc = nil
	}
	b.gitMu.Unlock()
	if svc == nil {
		opened, err := gitsvc.Open(ctx, path, gitsvc.Options{})
		if err != nil {
			return Folder{Path: path, State: "missing"}, nil, nil
		}
		b.gitMu.Lock()
		if b.active == id {
			b.git, b.gitFor = opened, path
		}
		b.gitMu.Unlock()
		svc = opened
	}
	branch, _ := svc.CurrentBranch(ctx)
	return Folder{Path: path, State: "linked", Branch: branch}, svc, nil
}

func (b *Bridge) WorkspaceFolder() (Folder, error) {
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	f, _, err := b.linked(ctx)
	return f, toError(err)
}

func (b *Bridge) PickWorkspaceFolder() (string, error) {
	if b.PickFolder == nil {
		return "", &Error{Code: "internal", Message: "the folder dialog is not available"}
	}
	path, err := b.PickFolder()
	if err != nil {
		return "", &Error{Code: "internal", Message: "the folder dialog failed"}
	}
	return path, nil
}

func (b *Bridge) OpenWorkspace(path string) (Folder, error) {
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	return b.linkTo(ctx, b.activeID(), path)
}

func (b *Bridge) CloneWorkspace(url, parentDir string) (Folder, error) {
	if b.activeID() == "" {
		return Folder{}, &Error{Code: "bad_request", Message: "no workspace is open"}
	}
	ctx, cancel := context.WithTimeout(context.Background(), cloneTimeout)
	defer cancel()
	dest, err := gitsvc.Clone(ctx, url, parentDir)
	if err != nil {
		return Folder{}, gitError(err)
	}
	return b.linkTo(ctx, b.activeID(), dest)
}

// linkTo links path's clone to workspaceID on this device, active or not.
func (b *Bridge) linkTo(ctx context.Context, workspaceID, path string) (Folder, error) {
	if workspaceID == "" {
		return Folder{}, &Error{Code: "bad_request", Message: "no workspace is open"}
	}
	root, err := gitsvc.IsRepo(path)
	if err != nil {
		return Folder{}, gitError(err)
	}
	previous, _, err := b.store.WorkspaceFolder(ctx, workspaceID)
	if err != nil {
		return Folder{}, toError(err)
	}
	if err := b.store.SetWorkspaceFolder(ctx, workspaceID, root); err != nil {
		return Folder{}, toError(err)
	}
	_ = b.store.TouchWorkspace(ctx, workspaceID, time.Now())
	b.gitMu.Lock()
	if previous != root {
		delete(b.selected, workspaceID)
	}
	b.gitMu.Unlock()
	if workspaceID != b.activeID() {
		branch := ""
		if svc, err := gitsvc.Open(ctx, root, gitsvc.Options{}); err == nil {
			branch, _ = svc.CurrentBranch(ctx)
		}
		return Folder{Path: root, State: "linked", Branch: branch}, nil
	}
	b.gitMu.Lock()
	b.git, b.gitFor = nil, ""
	b.gitMu.Unlock()
	f, _, err := b.linked(ctx)
	return f, toError(err)
}

const gitWriteTimeout = 3 * time.Minute // gitsvc bounds each command; this bounds the call

// read runs fn on the linked clone.
func read[T any](b *Bridge, fn func(context.Context, *gitsvc.Service) (T, error)) (T, error) {
	return onClone(b, callTimeout, fn)
}

func onClone[T any](b *Bridge, timeout time.Duration, fn func(context.Context, *gitsvc.Service) (T, error)) (T, error) {
	var zero T
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	f, svc, err := b.linked(ctx)
	if err != nil {
		return zero, toError(err)
	}
	if f.State != "linked" {
		return zero, errNotLinked
	}
	out, err := fn(ctx, svc)
	if err != nil {
		return zero, gitError(err)
	}
	return out, nil
}

// writeGit runs a write on the linked clone; a nil error needs no result.
func writeGit(b *Bridge, fn func(context.Context, *gitsvc.Service) error) error {
	_, err := onClone(b, gitWriteTimeout, func(ctx context.Context, s *gitsvc.Service) (struct{}, error) {
		return struct{}{}, fn(ctx, s)
	})
	return err
}

// GitSync also reads new pushes: the frontend calls it when the window regains focus and
// after every git action, which is when a push made elsewhere becomes visible.
func (b *Bridge) GitSync() (gitsvc.SyncState, error) {
	st, err := read(b, func(ctx context.Context, s *gitsvc.Service) (gitsvc.SyncState, error) { return s.Sync(ctx) })
	if err == nil {
		b.scanPushes(b.activeID())
	}
	return st, err
}

func (b *Bridge) GitAllBranches() ([]gitsvc.BranchRef, error) {
	return read(b, func(ctx context.Context, s *gitsvc.Service) ([]gitsvc.BranchRef, error) { return s.AllBranches(ctx) })
}

func (b *Bridge) GitRecentBranches(limit int) ([]gitsvc.RecentBranch, error) {
	return read(b, func(ctx context.Context, s *gitsvc.Service) ([]gitsvc.RecentBranch, error) {
		return s.RecentBranches(ctx, limit)
	})
}

// GitSchema reads the database schema from the clone's migrations and schema.prisma.
func (b *Bridge) GitSchema(stamp string) (*gitsvc.SchemaRead, error) {
	return read(b, func(ctx context.Context, s *gitsvc.Service) (*gitsvc.SchemaRead, error) {
		return s.Schema(ctx, stamp)
	})
}

func (b *Bridge) GitFetch() error {
	return writeGit(b, func(ctx context.Context, s *gitsvc.Service) error { return s.Fetch(ctx) })
}

func (b *Bridge) GitPull() error {
	return writeGit(b, func(ctx context.Context, s *gitsvc.Service) error { return s.Pull(ctx) })
}

func (b *Bridge) GitPush() error {
	err := writeGit(b, func(ctx context.Context, s *gitsvc.Service) error { return s.Push(ctx) })
	if err == nil {
		b.scanPushes(b.activeID())
	}
	return err
}

func (b *Bridge) GitCommit(pathsJSON, message string) error {
	var paths []string
	if err := json.Unmarshal([]byte(pathsJSON), &paths); err != nil {
		return &Error{Code: "bad_request", Message: "paths must be a JSON array of strings"}
	}
	return writeGit(b, func(ctx context.Context, s *gitsvc.Service) error { return s.Commit(ctx, paths, message) })
}

// GitCheckout and GitCreateBranch answer with the folder, whose branch is the new one.
func (b *Bridge) GitCheckout(name string) (Folder, error) {
	if err := writeGit(b, func(ctx context.Context, s *gitsvc.Service) error { return s.Checkout(ctx, name) }); err != nil {
		return Folder{}, err
	}
	return b.WorkspaceFolder()
}

func (b *Bridge) GitCreateBranch(name string) (Folder, error) {
	if err := writeGit(b, func(ctx context.Context, s *gitsvc.Service) error { return s.CreateBranch(ctx, name) }); err != nil {
		return Folder{}, err
	}
	return b.WorkspaceFolder()
}

func marshal[T any](v T, err error) (json.RawMessage, error) {
	if err != nil {
		return nil, err
	}
	return json.Marshal(v)
}

type FileListDTO struct {
	Files     []string `json:"files"`
	Truncated bool     `json:"truncated"`
}

func (b *Bridge) GitListFiles() (FileListDTO, error) {
	return read(b, func(ctx context.Context, s *gitsvc.Service) (FileListDTO, error) {
		files, truncated, err := s.ListFiles(ctx)
		return FileListDTO{Files: files, Truncated: truncated}, err
	})
}

func (b *Bridge) GitTree(ref string) (json.RawMessage, error) {
	return read(b, func(ctx context.Context, s *gitsvc.Service) (json.RawMessage, error) {
		return marshal(s.Tree(ctx, ref))
	})
}

func (b *Bridge) GitFile(path, ref string) (json.RawMessage, error) {
	return read(b, func(ctx context.Context, s *gitsvc.Service) (json.RawMessage, error) {
		return marshal(s.FileContent(ctx, path, ref))
	})
}

func (b *Bridge) GitDiff(path, from, to string) (json.RawMessage, error) {
	return read(b, func(ctx context.Context, s *gitsvc.Service) (json.RawMessage, error) {
		return marshal(s.Diff(ctx, path, from, to))
	})
}

// GitStatus also reads new pushes: the frontend calls it on every window focus, in any
// view, while GitSync only runs with Project open.
func (b *Bridge) GitStatus() (json.RawMessage, error) {
	out, err := read(b, func(ctx context.Context, s *gitsvc.Service) (json.RawMessage, error) {
		return marshal(s.Status(ctx))
	})
	if err == nil {
		b.scanPushes(b.activeID())
	}
	return out, err
}

func (b *Bridge) GitBranches() ([]string, error) {
	return read(b, func(ctx context.Context, s *gitsvc.Service) ([]string, error) {
		branches, err := s.Branches(ctx)
		if err != nil {
			return nil, err
		}
		names := make([]string, 0, len(branches))
		for _, br := range branches {
			names = append(names, br.Name)
		}
		return names, nil
	})
}

func (b *Bridge) GitHead() (string, error) {
	return read(b, func(ctx context.Context, s *gitsvc.Service) (string, error) {
		return s.Head(ctx)
	})
}

// GitCompare reads a pull request's files: origin/<branch> against its merge base with
// origin/<base>. It does not fetch.
func (b *Bridge) GitCompare(base, branch string) (*gitsvc.PrCompare, error) {
	return read(b, func(ctx context.Context, s *gitsvc.Service) (*gitsvc.PrCompare, error) {
		return s.Compare(ctx, base, branch)
	})
}

func (b *Bridge) GitDefaultBase() (string, error) {
	return read(b, func(ctx context.Context, s *gitsvc.Service) (string, error) { return s.DefaultBase(ctx) })
}

func (b *Bridge) GitIsMerged(headSha, base string) (bool, error) {
	return read(b, func(ctx context.Context, s *gitsvc.Service) (bool, error) { return s.IsMerged(ctx, headSha, base) })
}

// gitError maps gitsvc failures onto the bridge's Git codes. Only git's own clone message
// reaches the page; other local details stay out of it.
func gitError(err error) error {
	var ce *gitsvc.CloneError
	switch {
	case errors.As(err, &ce):
		return &Error{Code: "clone_failed", Message: ce.Message}
	case errors.Is(err, gitsvc.ErrNotRepo):
		return &Error{Code: "not_a_repo", Message: "that folder is not a git repository"}
	case errors.Is(err, gitsvc.ErrGitMissing):
		return &Error{Code: "git_missing", Message: "git is not installed"}
	case errors.Is(err, gitsvc.ErrDestinationExists):
		return &Error{Code: "destination_exists", Message: "the destination folder exists and is not empty"}
	case errors.Is(err, gitsvc.ErrInvalidURL):
		return &Error{Code: "bad_request", Message: "that is not a repository url"}
	case errors.Is(err, gitsvc.ErrPathOutsideRepo), errors.Is(err, gitsvc.ErrNotDirectory), errors.Is(err, gitsvc.ErrBinaryFile):
		return &Error{Code: "bad_request", Message: "invalid path"}
	case errors.Is(err, gitsvc.ErrBranchNotPushed):
		return &Error{Code: "branch_not_pushed", Message: "the branch is not on origin"}
	case errors.Is(err, gitsvc.ErrUnknownRef):
		return &Error{Code: "unknown_ref", Message: "the base branch is not on origin"}
	case errors.Is(err, gitsvc.ErrNotFound):
		return &Error{Code: "not_found", Message: "not found"}
	}
	var ge *gitsvc.GitError
	errors.As(err, &ge)
	gitMsg := func(fallback string) string {
		if ge != nil && ge.Message != "" {
			return ge.Message
		}
		return fallback
	}
	switch {
	case errors.Is(err, gitsvc.ErrDiverged):
		return &Error{Code: "diverged", Message: gitMsg("the branch and its upstream have diverged")}
	case errors.Is(err, gitsvc.ErrPushRejected):
		return &Error{Code: "push_rejected", Message: gitMsg("the remote rejected the push")}
	case errors.Is(err, gitsvc.ErrNothingToCommit):
		return &Error{Code: "nothing_to_commit", Message: "nothing to commit"}
	case errors.Is(err, gitsvc.ErrInvalidMessage):
		return &Error{Code: "bad_request", Message: "the commit message is empty"}
	case errors.Is(err, gitsvc.ErrInvalidBranch):
		return &Error{Code: "invalid_branch", Message: "that is not a valid branch name"}
	case errors.Is(err, gitsvc.ErrNoUpstreamTarget):
		return &Error{Code: "no_upstream", Message: "this branch has nowhere to pull from or push to"}
	case ge != nil:
		return &Error{Code: "git_failed", Message: ge.Message}
	}
	return toError(err)
}
