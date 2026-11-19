package bridge

import (
	"context"
	"time"

	"github.com/frannpineroo/teamup/desktop/internal/gitsvc"
	"github.com/frannpineroo/teamup/desktop/internal/localstore"
)

// RunWorkspace is what agent runs need from a workspace's sync.
type RunWorkspace = runWorkspace

// RunsConfig swaps the agent run reporter's dependencies; nil keeps the real one.
type RunsConfig struct {
	Workspace func(id string) RunWorkspace
	Now       func() time.Time
	Diffstat  func(ctx context.Context, dir string) ([]gitsvc.DiffstatEntry, error)
	Patch     func(ctx context.Context, dir string, maxBytes int) (string, error)
	After     func(d time.Duration) <-chan time.Time
	Gone      func(termID string) (bool, error)
}

// UseRuns configures the reporter and wires it to the current Terminals. The periodic
// refresh is left to the test (RunRefresh).
func UseRuns(b *Bridge, c RunsConfig) {
	if c.Workspace != nil {
		b.runs.workspace = c.Workspace
	}
	if c.Now != nil {
		b.runs.now = c.Now
	}
	if c.Diffstat != nil {
		b.runs.diffstat = c.Diffstat
	}
	if c.Patch != nil {
		b.runs.patch = c.Patch
	}
	if c.After != nil {
		b.runs.after = c.After
	}
	if c.Gone != nil {
		b.runs.gone = c.Gone
	}
	b.runs.every = time.Hour
	b.wireRuns()
}

func RunState(b *Bridge, termID, state string)   { b.runs.state(termID, state) }
func RunRefresh(b *Bridge, termID string)        { b.runs.refresh(termID) }
func RunFlush(b *Bridge, termID string)          { b.runs.flush(termID) }

// SetLocalData stores a snapshot body and the ops after it, as sync would have.
func SetLocalData(b *Bridge, workspaceID, snapshot string, ops ...string) error {
	ctx := context.Background()
	if err := b.store.ReplaceSnapshot(ctx, workspaceID, localstore.Snapshot{Seq: 1, Body: []byte(snapshot), FetchedAt: time.Now()}); err != nil {
		return err
	}
	stored := make([]localstore.Op, len(ops))
	for i, op := range ops {
		stored[i] = localstore.Op{Seq: int64(i + 2), Body: []byte(op)}
	}
	return b.store.AppendOps(ctx, workspaceID, stored)
}

// QueueLocal puts an op in the outbox, as Mutate from the frontend would.
func QueueLocal(b *Bridge, workspaceID, id, op string) error {
	return b.store.Enqueue(context.Background(), workspaceID, []localstore.OutboxOp{{ID: id, Body: []byte(op)}})
}
