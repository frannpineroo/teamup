package localstore

import (
	"context"
	"encoding/json"
	"time"
)

type Snapshot struct {
	Seq       int64
	Body      json.RawMessage // server snapshot JSON, verbatim
	FetchedAt time.Time
}

type Op struct {
	Seq  int64
	Body json.RawMessage // server op JSON, verbatim
}

// PushCursor is the newest reflog entry read for one remote ref (shared/entities.md
// push_cursor). The zero value means the ref had no reflog yet.
type PushCursor struct {
	SHA string
	At  time.Time
}

// Assignment is a task someone assigned to the user that they have not opened yet
// (shared/entities.md unseen_assignments). TaskTitle is empty when the op did not carry it,
// ActorName when the members could not be read.
type Assignment struct {
	WorkspaceID, TaskID, TaskTitle, ActorID, ActorName string
	OpSeq                                              int64
	At                                                 time.Time
}

// LocalWorktree is what git does not keep about a worktree on this device (shared/entities.md
// device_worktrees): the name shown and the task it is for.
type LocalWorktree struct {
	WorkspaceID, Path, Name, TaskID string
	CreatedAt                       time.Time
}

type OutboxOp struct {
	ID   string          // op id, the idempotency key
	Body json.RawMessage // op JSON as the frontend sent it
}

type Device struct{ ID, Name string }

// RecentFolder is a device_workspaces row, for Home's Recent list.
type RecentFolder struct {
	WorkspaceID  string
	LocalPath    string
	LastOpenedAt *time.Time
}

type Store interface {
	// Device returns the device identity, creating it on first use.
	Device(ctx context.Context) (Device, error)
	Snapshot(ctx context.Context, workspaceID string) (Snapshot, bool, error)
	// ReplaceSnapshot stores s and deletes local ops with seq <= s.Seq.
	ReplaceSnapshot(ctx context.Context, workspaceID string, s Snapshot) error
	// AppendOps stores server ops; an already stored seq is ignored.
	AppendOps(ctx context.Context, workspaceID string, ops []Op) error
	OpsSince(ctx context.Context, workspaceID string, since int64) ([]Op, error)
	OpCount(ctx context.Context, workspaceID string) (int, error)
	// Head is max(snapshot seq, max op seq), 0 when nothing is stored.
	Head(ctx context.Context, workspaceID string) (int64, error)
	// Enqueue appends to the outbox in order; an already queued id is ignored.
	Enqueue(ctx context.Context, workspaceID string, ops []OutboxOp) error
	// Outbox returns up to limit queued ops in submission order; limit <= 0 means all.
	Outbox(ctx context.Context, workspaceID string, limit int) ([]OutboxOp, error)
	Dequeue(ctx context.Context, workspaceID string, ids []string) error
	// SaveMe stores the last GET /v1/me answer; Me returns it (false when none).
	// The frontend asks for the session before anything else, so an offline launch
	// needs this copy to reach the local snapshot.
	SaveMe(ctx context.Context, body json.RawMessage) error
	Me(ctx context.Context) (json.RawMessage, bool, error)
	// ClearMe forgets it (sign-out).
	ClearMe(ctx context.Context) error
	// SaveLastSignIn records email as signed in (reason 'active'). MarkSignInExpired turns
	// an active row into 'expired', keeping the email; without an active row it does
	// nothing. LastSignIn reads the row (false when none); ClearLastSignIn deletes it.
	SaveLastSignIn(ctx context.Context, email string) error
	MarkSignInExpired(ctx context.Context) error
	LastSignIn(ctx context.Context) (email, reason string, found bool, err error)
	ClearLastSignIn(ctx context.Context) error
	// ClaimOwner records userID as the account the local data belongs to. When another
	// account owned it, every snapshot, op and outbox entry is deleted first and it
	// returns true: one user's private data and unsent ops never reach the next one.
	ClaimOwner(ctx context.Context, userID string) (bool, error)
	// WorkspaceFolder is this device's clone of the workspace's repository (false when
	// none is linked). SetWorkspaceFolder links or replaces it. Local only, never synced.
	WorkspaceFolder(ctx context.Context, workspaceID string) (string, bool, error)
	SetWorkspaceFolder(ctx context.Context, workspaceID, path string) error
	// RecentFolders lists this device's linked workspaces, most recently opened first.
	RecentFolders(ctx context.Context) ([]RecentFolder, error)
	// TouchWorkspace stamps last_opened_at on the workspace's row; no row, no change.
	TouchWorkspace(ctx context.Context, workspaceID string, at time.Time) error
	// PushCursors returns the push cursors of a workspace's linked clone, by ref; empty
	// when the clone has not been read yet. SavePushCursors upserts them. Linking another
	// folder (SetWorkspaceFolder with a different path) deletes them.
	PushCursors(ctx context.Context, workspaceID string) (map[string]PushCursor, error)
	SavePushCursors(ctx context.Context, workspaceID string, cursors map[string]PushCursor) error

	// LocalWorktrees is a workspace's rows, oldest first. SaveLocalWorktree upserts by path.
	LocalWorktrees(ctx context.Context, workspaceID string) ([]LocalWorktree, error)
	SaveLocalWorktree(ctx context.Context, w LocalWorktree) error
	DeleteLocalWorktree(ctx context.Context, workspaceID, path string) error

	// SaveSummaries stores the last GET /v1/workspaces/{id}/summaries answer; Summaries
	// returns it (false when none).
	SaveSummaries(ctx context.Context, workspaceID string, body json.RawMessage) error
	Summaries(ctx context.Context, workspaceID string) (json.RawMessage, bool, error)

	// AssignmentCursor returns the last op seq read looking for assignments in a workspace;
	// false when it has not been read yet.
	AssignmentCursor(ctx context.Context, workspaceID string) (int64, bool, error)
	SetAssignmentCursor(ctx context.Context, workspaceID string, seq int64) error
	DeleteAssignmentCursor(ctx context.Context, workspaceID string) error
	// AddUnseenAssignment upserts by workspace and task. UnseenAssignments is ordered by op
	// seq. SeeAssignment removes one.
	AddUnseenAssignment(ctx context.Context, a Assignment) error
	UnseenAssignments(ctx context.Context) ([]Assignment, error)
	SeeAssignment(ctx context.Context, workspaceID, taskID string) error
	Close() error
}
