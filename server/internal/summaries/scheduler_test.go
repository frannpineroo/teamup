package summaries

import (
	"context"
	"encoding/json"
	"sort"
	"sync"
	"testing"
	"time"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/store"
)

// fakeClock runs due timers synchronously inside Advance.
type fakeClock struct {
	mu     sync.Mutex
	now    time.Time
	timers []*fakeTimer
}

type fakeTimer struct {
	c       *fakeClock
	at      time.Time
	f       func()
	pending bool
}

func (c *fakeClock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.now
}

func (c *fakeClock) AfterFunc(d time.Duration, f func()) Timer {
	c.mu.Lock()
	defer c.mu.Unlock()
	t := &fakeTimer{c: c, at: c.now.Add(d), f: f, pending: true}
	c.timers = append(c.timers, t)
	return t
}

func (t *fakeTimer) Stop() bool {
	t.c.mu.Lock()
	defer t.c.mu.Unlock()
	was := t.pending
	t.pending = false
	return was
}

func (c *fakeClock) pending() int {
	c.mu.Lock()
	defer c.mu.Unlock()
	n := 0
	for _, t := range c.timers {
		if t.pending {
			n++
		}
	}
	return n
}

// Advance moves time forward by d, firing every timer due on the way in order.
func (c *fakeClock) Advance(d time.Duration) {
	c.mu.Lock()
	target := c.now.Add(d)
	c.mu.Unlock()
	for {
		c.mu.Lock()
		var next *fakeTimer
		for _, t := range c.timers {
			if t.pending && !t.at.After(target) && (next == nil || t.at.Before(next.at)) {
				next = t
			}
		}
		if next == nil {
			c.now = target
			c.mu.Unlock()
			return
		}
		next.pending = false
		c.now = next.at
		c.mu.Unlock()
		next.f()
	}
}

type schedEnv struct {
	*env
	clock *fakeClock
	sched *Scheduler
	stale [][]store.SummaryKey
	mu    sync.Mutex
}

func newSchedEnv(t *testing.T, prov Summarizer) *schedEnv {
	t.Helper()
	e := newEnv(t, false)
	se := &schedEnv{env: e, clock: &fakeClock{now: e.now}}
	if prov == nil {
		prov = e.prov
	}
	e.svc = NewService(Deps{Store: e.st, Provider: prov, Log: e.svc.d.Log, Now: se.clock.Now})
	se.sched = NewScheduler(e.svc, e.st, se.clock, 30*time.Second, 2*time.Minute)
	se.sched.OnStale = func(_ string, keys []store.SummaryKey) {
		se.mu.Lock()
		se.stale = append(se.stale, keys)
		se.mu.Unlock()
	}
	return se
}

// start runs the scheduler until the test ends.
func (se *schedEnv) start() {
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { done <- se.sched.Run(ctx) }()
	<-se.sched.started
	se.t.Cleanup(func() {
		cancel()
		select {
		case <-done:
		case <-time.After(5 * time.Second):
			se.t.Error("Run did not return")
		}
	})
}

func (se *schedEnv) notify(kind domain.OpKind, id string, payload any) {
	se.t.Helper()
	b, err := json.Marshal(payload)
	se.must(err)
	se.sched.Notify(ws, []domain.Op{{Op: kind, EntityType: kind.EntityType(), EntityID: id, Payload: b}})
	se.sched.idle()
}

func (se *schedEnv) advance(d time.Duration) {
	se.clock.Advance(d)
	se.sched.idle()
}

// calls counts model calls for scope.
func (se *schedEnv) calls(scope domain.SummaryScope) int {
	se.prov.mu.Lock()
	defer se.prov.mu.Unlock()
	n := 0
	for _, r := range se.prov.reqs {
		if r.Scope == scope {
			n++
		}
	}
	return n
}

func (se *schedEnv) task(id, branch string) {
	se.apply(func(tx store.Tx) error {
		return tx.PutTask(bg, &domain.Task{ID: id, WorkspaceID: ws, Seq: 1, Title: "Login", Status: domain.TaskInProgress,
			Branch: domain.Ptr(branch), CreatedBy: "u1", CreatedAt: se.now, UpdatedAt: se.now})
	})
}

// touchTask appends a task.update op and notifies it.
func (se *schedEnv) touchTask(id, title string) {
	payload := map[string]any{"title": title}
	se.op(domain.OpTaskUpdate, id, payload)
	se.notify(domain.OpTaskUpdate, id, payload)
}

func TestDebounceSingleRegeneration(t *testing.T) {
	se := newSchedEnv(t, nil)
	se.start()
	se.task("t1", "feat/a")
	for i := 0; i < 5; i++ {
		if i > 0 {
			se.advance(5 * time.Second)
		}
		se.touchTask("t1", "title "+string(rune('a'+i)))
	}
	// Last event at 20 s: nothing before 50 s, one call at 50 s.
	se.advance(29 * time.Second)
	if n := se.calls(domain.SummaryScopeBranch); n != 0 {
		t.Fatalf("calls before debounce = %d", n)
	}
	se.advance(time.Second)
	if n := se.calls(domain.SummaryScopeBranch); n != 1 {
		t.Fatalf("calls after debounce = %d", n)
	}
	if s := se.summary(branchKey("feat/a")); s.Status != domain.SummaryFresh {
		t.Fatalf("status = %s", s.Status)
	}
	se.mu.Lock()
	defer se.mu.Unlock()
	// Five branch marks, then the team once the branch content changed.
	if len(se.stale) != 6 || len(se.stale[0]) != 1 || se.stale[0][0] != branchKey("feat/a") || se.stale[5][0] != teamKey {
		t.Fatalf("OnStale = %v", se.stale)
	}
}

func TestMaxWait(t *testing.T) {
	se := newSchedEnv(t, nil)
	se.start()
	se.task("t1", "feat/a")
	for i := 0; i <= 5; i++ { // events at 0, 20, ..., 100 s
		if i > 0 {
			se.advance(20 * time.Second)
		}
		se.touchTask("t1", "title "+string(rune('a'+i)))
	}
	se.advance(19 * time.Second)
	if n := se.calls(domain.SummaryScopeBranch); n != 0 {
		t.Fatalf("calls at 119 s = %d", n)
	}
	se.advance(time.Second)
	if n := se.calls(domain.SummaryScopeBranch); n != 1 {
		t.Fatalf("calls at 120 s = %d", n)
	}
}

func TestStatusChangeSkipsDebounce(t *testing.T) {
	se := newSchedEnv(t, nil)
	se.start()
	se.run("r1", domain.RunRunning, "feat/a", se.now)
	se.notify(domain.OpAgentRunStart, "r1", map[string]any{"cli": "claude", "branch": "feat/a"})
	if n := se.calls(domain.SummaryScopeAgent); n != 0 {
		t.Fatalf("start op regenerated at once: %d", n)
	}

	se.setRunStatus("r1", domain.RunPaused)
	se.notify(domain.OpAgentRunUpdate, "r1", map[string]any{"status": domain.RunPaused})
	if n := se.calls(domain.SummaryScopeAgent); n != 1 {
		t.Fatalf("agent calls after status change = %d", n)
	}
	if n := se.calls(domain.SummaryScopeBranch); n != 0 {
		t.Fatalf("branch should still wait: %d", n)
	}

	// Same status again: debounced like any other event.
	se.op(domain.OpAgentRunUpdate, "r1", map[string]any{"status": domain.RunPaused})
	se.notify(domain.OpAgentRunUpdate, "r1", map[string]any{"status": domain.RunPaused})
	if n := se.calls(domain.SummaryScopeAgent); n != 1 {
		t.Fatalf("same status skipped debounce: %d", n)
	}
	se.advance(30 * time.Second)
	if n := se.calls(domain.SummaryScopeAgent); n != 2 {
		t.Fatalf("agent calls after debounce = %d", n)
	}
}

func TestTeamCascade(t *testing.T) {
	se := newSchedEnv(t, nil)
	se.start()
	se.task("t1", "feat/a")
	se.touchTask("t1", "one")
	se.advance(30 * time.Second) // branch regenerates with a change
	if n := se.calls(domain.SummaryScopeBranch); n != 1 {
		t.Fatalf("branch calls = %d", n)
	}
	if s := se.summary(teamKey); s.Status != domain.SummaryStale {
		t.Fatalf("team not marked stale: %+v", s)
	}
	se.mu.Lock()
	last := se.stale[len(se.stale)-1]
	se.mu.Unlock()
	if len(last) != 1 || last[0] != teamKey {
		t.Fatalf("OnStale for team = %v", last)
	}
	se.advance(29 * time.Second)
	if n := se.calls(domain.SummaryScopeTeam); n != 0 {
		t.Fatalf("team before its debounce = %d", n)
	}
	se.advance(time.Second)
	if n := se.calls(domain.SummaryScopeTeam); n != 1 {
		t.Fatalf("team calls = %d", n)
	}

	// The branch is marked again but already regenerated when its timer fires: no change, no team.
	se.touchTask("t1", "two")
	if _, err := se.svc.Regenerate(bg, ws, branchKey("feat/a")); err != nil {
		t.Fatal(err)
	}
	se.advance(30 * time.Second)
	se.advance(2 * time.Minute)
	if n := se.calls(domain.SummaryScopeTeam); n != 1 {
		t.Fatalf("team regenerated without a child change: %d", n)
	}
	if n := se.clock.pending(); n != 0 {
		t.Fatalf("pending timers = %d", n)
	}
}

func TestTeamNoCascadeOnHashHit(t *testing.T) {
	se := newSchedEnv(t, nil)
	se.start()
	se.task("t1", "feat/a")
	se.touchTask("t1", "one")
	se.advance(30 * time.Second) // branch content changes
	se.advance(30 * time.Second) // team regenerates
	if b, tm := se.calls(domain.SummaryScopeBranch), se.calls(domain.SummaryScopeTeam); b != 1 || tm != 1 {
		t.Fatalf("branch = %d, team = %d", b, tm)
	}

	// An event that does not change the branch's input: marked stale, regenerated by its
	// timer with a hash hit, so only the status changes and the team is not scheduled.
	se.notify(domain.OpTaskUpdate, "t1", map[string]any{"title": "one"})
	if s := se.summary(branchKey("feat/a")); s.Status != domain.SummaryStale {
		t.Fatalf("branch not stale: %s", s.Status)
	}
	se.advance(30 * time.Second)
	if s := se.summary(branchKey("feat/a")); s.Status != domain.SummaryFresh {
		t.Fatalf("branch status = %s", s.Status)
	}
	if n := se.clock.pending(); n != 0 {
		t.Fatalf("team scheduled after a hash hit: %d timers", n)
	}
	se.advance(2 * time.Minute)
	if b, tm := se.calls(domain.SummaryScopeBranch), se.calls(domain.SummaryScopeTeam); b != 1 || tm != 1 {
		t.Fatalf("branch = %d, team = %d", b, tm)
	}
	if s := se.summary(teamKey); s.Status != domain.SummaryFresh {
		t.Fatalf("team status = %s", s.Status)
	}
}

func TestRunResumesStaleTeam(t *testing.T) {
	se := newSchedEnv(t, nil)
	se.task("t1", "feat/a")
	se.op(domain.OpTaskUpdate, "t1", map[string]any{"title": "one"})
	if _, err := se.svc.Regenerate(bg, ws, branchKey("feat/a")); err != nil {
		t.Fatal(err)
	}
	// A team marked stale by a previous process.
	se.must(se.st.MarkSummariesStale(bg, ws, []store.SummaryKey{teamKey}, se.now))
	se.start()
	se.advance(30 * time.Second)
	if n := se.calls(domain.SummaryScopeTeam); n != 1 {
		t.Fatalf("team calls = %d", n)
	}
	if s := se.summary(teamKey); s.Status != domain.SummaryFresh || s.Headline == "" {
		t.Fatalf("team = %+v", s)
	}
}

// A timer that fired but lost the race with a re-arm must not regenerate early.
func TestRearmIgnoresStaleFire(t *testing.T) {
	se := newSchedEnv(t, nil)
	se.start()
	se.task("t1", "feat/a")
	se.touchTask("t1", "one")
	se.clock.mu.Lock()
	old := se.clock.timers[len(se.clock.timers)-1]
	se.clock.mu.Unlock()
	se.advance(10 * time.Second)
	se.touchTask("t1", "two") // re-arms to 40 s
	old.f()                   // the old callback runs anyway
	se.sched.idle()
	if n := se.calls(domain.SummaryScopeBranch); n != 0 {
		t.Fatalf("stale fire regenerated: %d", n)
	}
	se.advance(30 * time.Second)
	if n := se.calls(domain.SummaryScopeBranch); n != 1 {
		t.Fatalf("calls after debounce = %d", n)
	}
}

func TestUnrelatedOpsMarkNothing(t *testing.T) {
	se := newSchedEnv(t, nil)
	se.start()
	se.notify(domain.OpLabelCreate, "l1", map[string]any{"name": "bug", "color": "red"})
	se.notify(domain.OpThreadRead, "th1", map[string]any{})
	all, err := se.st.ListSummaries(bg, ws)
	se.must(err)
	if len(all) != 0 || se.clock.pending() != 0 || len(se.stale) != 0 {
		t.Fatalf("summaries = %v, timers = %d, OnStale = %v", all, se.clock.pending(), se.stale)
	}
}

func TestRunResumesStaleOnStart(t *testing.T) {
	se := newSchedEnv(t, nil)
	se.run("r1", domain.RunRunning, "feat/a", se.now)
	se.must(se.st.MarkSummariesStale(bg, ws, []store.SummaryKey{agentKey("r1")}, se.now.Add(-time.Hour)))
	se.start()
	if n := se.clock.pending(); n != 1 {
		t.Fatalf("pending timers after start = %d", n)
	}
	se.advance(29 * time.Second)
	if n := se.calls(domain.SummaryScopeAgent); n != 0 {
		t.Fatalf("calls before debounce = %d", n)
	}
	se.advance(time.Second)
	if n := se.calls(domain.SummaryScopeAgent); n != 1 {
		t.Fatalf("calls after debounce = %d", n)
	}
	if s := se.summary(agentKey("r1")); s.Status != domain.SummaryFresh || s.DirtyAt != nil {
		t.Fatalf("summary = %+v", s)
	}
}

// blocking holds every call until released, and records the most calls running at once.
type blocking struct {
	*Fake
	started chan struct{}
	release chan struct{}
	mu      sync.Mutex
	active  int
	max     int
	scopes  []string
}

func (b *blocking) Summarize(ctx context.Context, req Request) (Result, error) {
	b.mu.Lock()
	b.active++
	if b.active > b.max {
		b.max = b.active
	}
	b.scopes = append(b.scopes, string(req.Scope))
	b.mu.Unlock()
	b.started <- struct{}{}
	<-b.release
	b.mu.Lock()
	b.active--
	b.mu.Unlock()
	return b.Fake.Summarize(ctx, req)
}

func TestOnePerWorkspace(t *testing.T) {
	prov := &blocking{Fake: NewFake(), started: make(chan struct{}, 4), release: make(chan struct{})}
	se := newSchedEnv(t, prov)
	se.start()
	se.run("r1", domain.RunRunning, "feat/a", se.now)
	se.notify(domain.OpAgentRunStart, "r1", map[string]any{"cli": "claude", "branch": "feat/a"})

	se.clock.Advance(30 * time.Second) // agent r1 and branch feat/a are both due
	wait := func() {
		select {
		case <-prov.started:
		case <-time.After(5 * time.Second):
			t.Fatal("no call started")
		}
	}
	wait()
	select {
	case <-prov.started:
		t.Fatal("second regeneration of the same workspace started while the first runs")
	case <-time.After(100 * time.Millisecond):
	}
	prov.release <- struct{}{}
	wait()
	prov.release <- struct{}{}
	se.sched.idle()

	prov.mu.Lock()
	defer prov.mu.Unlock()
	sort.Strings(prov.scopes)
	if prov.max != 1 || len(prov.scopes) != 2 || prov.scopes[0] != "agent" || prov.scopes[1] != "branch" {
		t.Fatalf("max = %d, scopes = %v", prov.max, prov.scopes)
	}
}
