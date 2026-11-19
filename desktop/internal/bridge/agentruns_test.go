//go:build !windows

package bridge_test

import (
	"context"
	"encoding/json"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/frannpineroo/teamup/desktop/internal/bridge"
	"github.com/frannpineroo/teamup/desktop/internal/gitsvc"
	"github.com/frannpineroo/teamup/desktop/internal/syncsvc"
)

type runOp struct {
	ID         string         `json:"id"`
	Op         string         `json:"op"`
	EntityType string         `json:"entityType"`
	EntityID   string         `json:"entityId"`
	ActorKind  string         `json:"actorKind"`
	Payload    map[string]any `json:"payload"`
}

// fakeRunWS stands in for a workspace's sync: it records the ops the reporter queues.
type fakeRunWS struct {
	mu       sync.Mutex
	features syncsvc.Features
	ops      []runOp
}

func (f *fakeRunWS) Features() syncsvc.Features {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.features
}

func (f *fakeRunWS) Mutate(_ context.Context, ops []json.RawMessage) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, raw := range ops {
		var op runOp
		if err := json.Unmarshal(raw, &op); err != nil {
			return err
		}
		f.ops = append(f.ops, op)
	}
	return nil
}

func (f *fakeRunWS) all() []runOp {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]runOp(nil), f.ops...)
}

func (f *fakeRunWS) updates() []runOp {
	var out []runOp
	for _, op := range f.all() {
		if op.Op == "agent.run.update" {
			out = append(out, op)
		}
	}
	return out
}

func (f *fakeRunWS) lastStatus() string {
	u := f.updates()
	if len(u) == 0 {
		return ""
	}
	s, _ := u[len(u)-1].Payload["status"].(string)
	return s
}

func runsBridge(t *testing.T, ws *fakeRunWS, c bridge.RunsConfig) *bridge.Bridge {
	t.Helper()
	b, _ := terminalBridge(t)
	root := initRepo(t, t.TempDir())
	if _, err := b.OpenWorkspace(root); err != nil {
		t.Fatal(err)
	}
	c.Workspace = func(id string) bridge.RunWorkspace {
		if id == "ws" {
			return ws
		}
		return nil
	}
	bridge.UseRuns(b, c)
	return b
}

func openAgent(t *testing.T, b *bridge.Bridge, ws *fakeRunWS, taskID string) string {
	t.Helper()
	info, err := b.TerminalOpen("ws", "claude", taskID, 3, "", 80, 24, "")
	if err != nil {
		t.Fatal(err)
	}
	waitFor(t, "agent.run.start", func() bool { return len(ws.all()) > 0 })
	return info.ID
}

func TestAgentTerminalEmitsStart(t *testing.T) {
	ws := &fakeRunWS{}
	b := runsBridge(t, ws, bridge.RunsConfig{})
	openAgent(t, b, ws, "task-1")
	start := ws.all()[0]
	if start.Op != "agent.run.start" || start.EntityType != "agentRun" || !strings.HasPrefix(start.EntityID, "run-") ||
		start.ID == "" || start.ActorKind != "user" {
		t.Fatalf("start = %+v", start)
	}
	if start.Payload["cli"] != "claude" || start.Payload["taskId"] != "task-1" || start.Payload["branch"] != "main" {
		t.Fatalf("payload = %+v", start.Payload)
	}

	other := &fakeRunWS{}
	b2 := runsBridge(t, other, bridge.RunsConfig{})
	openAgent(t, b2, other, "")
	if _, ok := other.all()[0].Payload["taskId"]; ok {
		t.Fatalf("payload without a task = %+v", other.all()[0].Payload)
	}
}

func TestShellTerminalEmitsNothing(t *testing.T) {
	ws := &fakeRunWS{}
	b := runsBridge(t, ws, bridge.RunsConfig{})
	info, err := b.TerminalOpen("ws", "", "", 0, "", 80, 24, "")
	if err != nil {
		t.Fatal(err)
	}
	bridge.RunState(b, info.ID, "working")
	b.TerminalWrite(info.ID, "exit 0\r")
	waitFor(t, "shell exit", func() bool { return len(b.TerminalList()) == 0 })
	time.Sleep(200 * time.Millisecond)
	if ops := ws.all(); len(ops) != 0 {
		t.Fatalf("a shell queued %+v", ops)
	}
}

func TestStateMapsToStatus(t *testing.T) {
	rows := []struct {
		name string
		act  func(b *bridge.Bridge, id string)
		want string
	}{
		{"waiting", func(b *bridge.Bridge, id string) { bridge.RunState(b, id, "waiting") }, "paused"},
		{"working", func(b *bridge.Bridge, id string) {
			bridge.RunState(b, id, "waiting")
			bridge.RunState(b, id, "working")
		}, "running"},
		{"exit 0", func(b *bridge.Bridge, id string) { b.TerminalWrite(id, "exit 0\r") }, "succeeded"},
		{"exit 3", func(b *bridge.Bridge, id string) { b.TerminalWrite(id, "exit 3\r") }, "failed"},
		{"closed", func(b *bridge.Bridge, id string) { b.TerminalClose(id) }, "cancelled"},
	}
	for _, row := range rows {
		t.Run(row.name, func(t *testing.T) {
			ws := &fakeRunWS{}
			b := runsBridge(t, ws, bridge.RunsConfig{})
			id := openAgent(t, b, ws, "")
			row.act(b, id)
			waitFor(t, row.want, func() bool { return ws.lastStatus() == row.want })
			if row.want == "succeeded" || row.want == "failed" || row.want == "cancelled" {
				waitFor(t, "exit", func() bool { return len(b.TerminalList()) == 0 })
				time.Sleep(200 * time.Millisecond)
				if u := ws.updates(); len(u) != 1 {
					t.Fatalf("updates after the end = %+v", u)
				}
			}
		})
	}
}

// clock is a settable fake time.
type clock struct {
	mu sync.Mutex
	t  time.Time
}

func (c *clock) now() time.Time  { c.mu.Lock(); defer c.mu.Unlock(); return c.t }
func (c *clock) set(t time.Time) { c.mu.Lock(); c.t = t; c.mu.Unlock() }

type fakeDiff struct {
	mu   sync.Mutex
	path string
}

func (d *fakeDiff) set(p string) { d.mu.Lock(); d.path = p; d.mu.Unlock() }
func (d *fakeDiff) diffstat(context.Context, string) ([]gitsvc.DiffstatEntry, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	return []gitsvc.DiffstatEntry{{Path: d.path, Additions: 1}}, nil
}

func diffPath(op runOp) string {
	list, _ := op.Payload["diffstat"].([]any)
	if len(list) != 1 {
		return ""
	}
	e, _ := list[0].(map[string]any)
	p, _ := e["path"].(string)
	return p
}

func TestDiffstatThrottle(t *testing.T) {
	t0 := time.Unix(1_700_000_000, 0)
	clk := &clock{t: t0}
	diff := &fakeDiff{path: "a.go"}
	ws := &fakeRunWS{}
	b := runsBridge(t, ws, bridge.RunsConfig{Now: clk.now, Diffstat: diff.diffstat})
	id := openAgent(t, b, ws, "")

	bridge.RunState(b, id, "waiting")
	bridge.RunState(b, id, "working")
	bridge.RunFlush(b, id)
	u := ws.updates()
	if len(u) != 2 || diffPath(u[0]) != "a.go" || diffPath(u[1]) != "a.go" {
		t.Fatalf("status changes = %+v", u)
	}

	diff.set("b.go")
	clk.set(t0.Add(5 * time.Second))
	bridge.RunRefresh(b, id)
	bridge.RunFlush(b, id)
	if n := len(ws.updates()); n != 2 {
		t.Fatalf("a diffstat-only update within 10 s went out (%d updates)", n)
	}

	clk.set(t0.Add(11 * time.Second))
	bridge.RunRefresh(b, id)
	bridge.RunFlush(b, id)
	u = ws.updates()
	if len(u) != 3 || diffPath(u[2]) != "b.go" || u[2].Payload["status"] != "running" {
		t.Fatalf("after 10 s = %+v", u)
	}

	clk.set(t0.Add(40 * time.Second))
	bridge.RunRefresh(b, id)
	bridge.RunFlush(b, id)
	if n := len(ws.updates()); n != 3 {
		t.Fatalf("an unchanged diffstat went out (%d updates)", n)
	}

	bridge.RunState(b, id, "waiting")
	diff.set("c.go")
	clk.set(t0.Add(5 * time.Minute))
	bridge.RunRefresh(b, id)
	bridge.RunFlush(b, id)
	if n := len(ws.updates()); n != 4 {
		t.Fatalf("a paused run refreshed its diffstat (%d updates)", n)
	}
}

func TestPatchOnlyWhenFeatureOn(t *testing.T) {
	for _, on := range []bool{false, true} {
		ws := &fakeRunWS{features: syncsvc.Features{Summaries: true, SummarySendCode: on}}
		var mu sync.Mutex
		var limits []int
		patch := func(_ context.Context, _ string, maxBytes int) (string, error) {
			mu.Lock()
			limits = append(limits, maxBytes)
			mu.Unlock()
			return "diff --git a/x b/x", nil
		}
		b := runsBridge(t, ws, bridge.RunsConfig{Patch: patch})
		id := openAgent(t, b, ws, "")
		bridge.RunState(b, id, "waiting")
		bridge.RunFlush(b, id)
		u := ws.updates()
		if len(u) != 1 {
			t.Fatalf("on=%v updates = %+v", on, u)
		}
		got, has := u[0].Payload["patch"]
		mu.Lock()
		calls := append([]int(nil), limits...)
		mu.Unlock()
		if on && (got != "diff --git a/x b/x" || len(calls) != 1 || calls[0] != 20*1024) {
			t.Fatalf("on: patch = %v, limits = %v", got, calls)
		}
		if !on && (has || len(calls) != 0) {
			t.Fatalf("off: patch = %v, limits = %v", got, calls)
		}
	}
}

func TestResumeEmitsStart(t *testing.T) {
	ws := &fakeRunWS{}
	b := runsBridge(t, ws, bridge.RunsConfig{})
	f, err := b.WorkspaceFolder()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := b.TerminalResume("ws", "claude", "abc-123", f.Path, 80, 24); err != nil {
		t.Fatal(err)
	}
	waitFor(t, "agent.run.start", func() bool { return len(ws.all()) > 0 })
	start := ws.all()[0]
	if start.Op != "agent.run.start" || start.Payload["cli"] != "claude" || start.Payload["branch"] != "main" {
		t.Fatalf("start = %+v", start)
	}
}
