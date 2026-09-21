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

type OutboxOp struct {
	ID   string          // op id, the idempotency key
	Body json.RawMessage // op JSON as the frontend sent it
}

type Device struct{ ID, Name string }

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
	Close() error
}
