package bridge

import (
	"context"
	"time"

	"github.com/frannpineroo/teamup/desktop/internal/gitsvc"
)

// RunWorkspace is what agent runs need from a workspace's sync.
type RunWorkspace = runWorkspace

// RunsConfig swaps the agent run reporter's dependencies; nil keeps the real one.
type RunsConfig struct {
	Workspace func(id string) RunWorkspace
	Now       func() time.Time
	Diffstat  func(ctx context.Context, dir string) ([]gitsvc.DiffstatEntry, error)
	Patch     func(ctx context.Context, dir string, maxBytes int) (string, error)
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
	b.runs.every = time.Hour
	b.wireRuns()
}

func RunState(b *Bridge, termID, state string) { b.runs.state(termID, state) }
func RunRefresh(b *Bridge, termID string)      { b.runs.refresh(termID) }
func RunFlush(b *Bridge, termID string)        { b.runs.flush(termID) }
