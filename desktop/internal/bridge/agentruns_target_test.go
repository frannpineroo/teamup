package bridge

import (
	"context"
	"encoding/json"
	"sync"
	"testing"
	"time"

	"github.com/frannpineroo/teamup/desktop/internal/gitsvc"
	"github.com/frannpineroo/teamup/desktop/internal/syncsvc"
)

type targetTestWorkspace struct {
	mu  sync.Mutex
	ops []json.RawMessage
}

func (w *targetTestWorkspace) Features() syncsvc.Features { return syncsvc.Features{} }
func (w *targetTestWorkspace) Mutate(_ context.Context, ops []json.RawMessage) error {
	w.mu.Lock()
	w.ops = append(w.ops, ops...)
	w.mu.Unlock()
	return nil
}

func TestAgentRunTargetTracksStatusAndStaysUntilTerminalClose(t *testing.T) {
	ws := &targetTestWorkspace{}
	runs := &agentRuns{
		workspace: func(string) runWorkspace { return ws },
		locate: func(context.Context, string, string) (string, string, bool) {
			return "feat/login", "task-42", true
		},
		taskKnown:    func(context.Context, string, string) bool { return true },
		actor:        func(context.Context) string { return "user-1" },
		now:          time.Now,
		diffstat:     func(context.Context, string) ([]gitsvc.DiffstatEntry, error) { return nil, nil },
		every:        time.Hour,
		runs:         map[string]*agentRun{},
		targetsByRun: map[string]AgentRunTarget{},
		runsByTerm:   map[string]string{},
	}
	b := &Bridge{runs: runs}
	termID := "terminal-1"
	runs.open(termID, "ws-1", "claude", "task-42", "/worktree", false)
	waitForTarget := func(status string) string {
		t.Helper()
		deadline := time.Now().Add(time.Second)
		for time.Now().Before(deadline) {
			runs.mu.Lock()
			var target AgentRunTarget
			for id, value := range runs.targetsByRun {
				target = value
				if target.Status == status {
					runs.mu.Unlock()
					if target.TerminalID != termID || target.TaskID != "task-42" {
						t.Fatalf("target = %+v", target)
					}
					return id
				}
			}
			runs.mu.Unlock()
			time.Sleep(time.Millisecond)
		}
		t.Fatalf("target did not reach status %q", status)
		return ""
	}
	runID := waitForTarget("running")
	if runID == termID {
		t.Fatalf("run ID must differ from terminal ID: %q", runID)
	}
	if target, err := b.AgentRunTarget(runID); err != nil || target == nil || target.Status != "running" {
		t.Fatalf("AgentRunTarget running = %+v, %v", target, err)
	}
	runs.state(termID, "waiting")
	runs.flush(termID)
	waitForTarget("paused")
	runs.exit(termID, 0)
	waitForTarget("succeeded")
	deadline := time.Now().Add(time.Second)
	for time.Now().Before(deadline) && runs.get(termID) != nil {
		time.Sleep(time.Millisecond)
	}
	if target, err := b.AgentRunTarget(runID); err != nil || target == nil || target.Status != "succeeded" {
		t.Fatalf("completed target = %+v, %v; want retained succeeded target", target, err)
	}
	runs.closed(termID)
	if target, err := b.AgentRunTarget(runID); err != nil || target != nil {
		t.Fatalf("target after terminal close = %+v, %v; want nil", target, err)
	}
}
