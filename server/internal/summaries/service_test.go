package summaries

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/store"
	"github.com/frannpineroo/teamup/server/internal/store/memstore"
)

var bg = context.Background()

// recorder delegates to a Fake and keeps every request it saw.
type recorder struct {
	*Fake
	mu   sync.Mutex
	reqs []Request
}

func (r *recorder) Summarize(ctx context.Context, req Request) (Result, error) {
	r.mu.Lock()
	r.reqs = append(r.reqs, req)
	r.mu.Unlock()
	return r.Fake.Summarize(ctx, req)
}

func (r *recorder) last(t *testing.T) Request {
	t.Helper()
	r.mu.Lock()
	defer r.mu.Unlock()
	if len(r.reqs) == 0 {
		t.Fatal("no model call")
	}
	return r.reqs[len(r.reqs)-1]
}

type env struct {
	t     *testing.T
	st    *memstore.Store
	prov  *recorder
	svc   *Service
	now   time.Time
	log   *bytes.Buffer
	saved []domain.Summary
	opN   int
}

const ws = "w1"

func newEnv(t *testing.T, sendCode bool) *env {
	t.Helper()
	e := &env{t: t, st: memstore.New(), prov: &recorder{Fake: NewFake()}, log: &bytes.Buffer{},
		now: time.Date(2026, 11, 19, 12, 0, 0, 0, time.UTC)}
	n := e.now.Add(-30 * 24 * time.Hour)
	e.must(e.st.CreateUser(bg, &domain.User{ID: "u1", Email: "ana@example.com", Name: "Ana Gómez", Initials: "AG", CreatedAt: n, UpdatedAt: n}))
	e.must(e.st.CreateOrg(bg, &domain.Organization{ID: "o1", Name: "o1", Slug: "o1", LicenseKind: domain.LicenseStandard, CreatedAt: n, UpdatedAt: n}))
	e.must(e.st.CreateWorkspace(bg, &domain.Workspace{ID: ws, OrgID: "o1", Name: "w1", DefaultBranch: "main", CreatedAt: n, UpdatedAt: n}))
	e.must(e.st.PutWorkspaceMembership(bg, &domain.WorkspaceMembership{WorkspaceID: ws, UserID: "u1", Role: domain.RoleOwner, CreatedAt: n}))
	e.svc = NewService(Deps{
		Store: e.st, Provider: e.prov, SendCode: sendCode,
		Log: slog.New(slog.NewTextHandler(e.log, nil)),
		Now: func() time.Time { return e.now },
		OnSaved: func(_ string, s domain.Summary) {
			e.saved = append(e.saved, s)
		},
	})
	return e
}

func (e *env) must(err error) {
	e.t.Helper()
	if err != nil {
		e.t.Fatal(err)
	}
}

func (e *env) apply(fn func(tx store.Tx) error) {
	e.t.Helper()
	e.must(e.st.Apply(bg, ws, func(_ context.Context, tx store.Tx) error { return fn(tx) }))
}

// op appends an op to the oplog and returns its seq.
func (e *env) op(kind domain.OpKind, entityID string, payload any) int64 {
	e.t.Helper()
	b, err := json.Marshal(payload)
	e.must(err)
	e.opN++
	var seq int64
	e.apply(func(tx store.Tx) error {
		var err error
		seq, err = tx.AppendOp(bg, &domain.Op{ID: fmt.Sprintf("op%d", e.opN), Op: kind, EntityType: kind.EntityType(),
			EntityID: entityID, Payload: b, ActorID: "u1", ActorKind: domain.ActorUser, At: e.now})
		return err
	})
	return seq
}

// run stores an agent run and its start op.
func (e *env) run(id string, status domain.AgentRunStatus, branch string, lastActivity time.Time) {
	e.t.Helper()
	e.apply(func(tx store.Tx) error {
		return tx.PutAgentRun(bg, &domain.AgentRun{ID: id, WorkspaceID: ws, CLI: domain.Ptr("claude"), Branch: domain.Ptr(branch),
			StartedBy: domain.Ptr("u1"), Status: status, LastActivityAt: domain.Ptr(lastActivity), StartedAt: domain.Ptr(lastActivity),
			CreatedAt: lastActivity, UpdatedAt: lastActivity})
	})
	e.op(domain.OpAgentRunStart, id, map[string]any{"cli": "claude", "branch": branch})
}

func (e *env) setRunStatus(id string, status domain.AgentRunStatus) {
	e.t.Helper()
	e.apply(func(tx store.Tx) error {
		r, err := tx.GetAgentRun(bg, id)
		if err != nil {
			return err
		}
		r.Status = status
		r.LastActivityAt = domain.Ptr(e.now)
		return tx.PutAgentRun(bg, r)
	})
	e.op(domain.OpAgentRunUpdate, id, map[string]any{"status": status})
}

// regen reports whether anything visible changed (status or content).
func (e *env) regen(key store.SummaryKey) bool {
	e.t.Helper()
	o, err := e.svc.Regenerate(bg, ws, key)
	e.must(err)
	return o.StatusChanged || o.ContentChanged
}

func (e *env) summary(key store.SummaryKey) *domain.Summary {
	e.t.Helper()
	s, err := e.st.GetSummary(bg, ws, key)
	e.must(err)
	return s
}

func agentKey(id string) store.SummaryKey {
	return store.SummaryKey{Scope: domain.SummaryScopeAgent, SubjectID: id}
}

func branchKey(b string) store.SummaryKey {
	return store.SummaryKey{Scope: domain.SummaryScopeBranch, SubjectID: b}
}

var teamKey = store.SummaryKey{Scope: domain.SummaryScopeTeam, SubjectID: ws}

func decodeInput(t *testing.T, req Request) subjectInput {
	t.Helper()
	var in subjectInput
	if err := json.Unmarshal(req.Input, &in); err != nil {
		t.Fatalf("input %s: %v", req.Input, err)
	}
	return in
}

func TestRegenerateOutcome(t *testing.T) {
	e := newEnv(t, false)
	e.run("run1", domain.RunRunning, "feat/a", e.now)
	o, err := e.svc.Regenerate(bg, ws, agentKey("run1"))
	if err != nil || !o.StatusChanged || !o.ContentChanged {
		t.Fatalf("first: outcome=%+v err=%v", o, err)
	}
	// Stale with the same input: a hash hit changes the status only.
	e.mustMark(agentKey("run1"), e.now)
	o, err = e.svc.Regenerate(bg, ws, agentKey("run1"))
	if err != nil || !o.StatusChanged || o.ContentChanged {
		t.Fatalf("hash hit: outcome=%+v err=%v", o, err)
	}
	// A failure keeps the content.
	e.setRunStatus("run1", domain.RunPaused)
	e.prov.FailNext(errors.New("down"))
	o, err = e.svc.Regenerate(bg, ws, agentKey("run1"))
	if err != nil || !o.StatusChanged || o.ContentChanged {
		t.Fatalf("failure: outcome=%+v err=%v", o, err)
	}
}

func TestTeamNoInputClearsStale(t *testing.T) {
	e := newEnv(t, false)
	e.mustMark(teamKey, e.now)
	o, err := e.svc.Regenerate(bg, ws, teamKey)
	if err != nil || !o.StatusChanged || o.ContentChanged {
		t.Fatalf("outcome=%+v err=%v", o, err)
	}
	if e.prov.Calls() != 0 {
		t.Fatalf("calls = %d", e.prov.Calls())
	}
	s := e.summary(teamKey)
	if s.Status != domain.SummaryFresh || s.DirtyAt != nil || s.Headline != "" || s.GeneratedAt != nil {
		t.Fatalf("team = %+v", s)
	}
}

func TestRegenerateSkipsModelWhenHashSame(t *testing.T) {
	e := newEnv(t, false)
	e.run("run1", domain.RunRunning, "feat/a", e.now)
	if !e.regen(agentKey("run1")) {
		t.Fatal("first regenerate should change")
	}
	if e.regen(agentKey("run1")) {
		t.Fatal("second regenerate changed")
	}
	if e.prov.Calls() != 1 {
		t.Fatalf("calls = %d", e.prov.Calls())
	}
	s := e.summary(agentKey("run1"))
	if s.Status != domain.SummaryFresh || s.InputHash == nil || s.GeneratedAt == nil || !s.GeneratedAt.Equal(e.now) {
		t.Fatalf("summary = %+v", s)
	}
	if len(e.saved) != 1 {
		t.Fatalf("OnSaved calls = %d", len(e.saved))
	}
}

func TestRegenerateIncrementalInput(t *testing.T) {
	e := newEnv(t, false)
	e.run("run1", domain.RunRunning, "feat/a", e.now) // seq 1
	e.setRunStatus("run1", domain.RunPaused)          // seq 2
	n := int64(2)
	e.must(e.st.PutSummary(bg, &domain.Summary{ID: "sum1", WorkspaceID: ws, Scope: domain.SummaryScopeAgent, SubjectID: "run1",
		Headline: "Old headline", Bullets: []domain.SummaryBullet{{Text: "old bullet", Source: domain.SummarySource{Type: domain.SourceAgentRun, ID: "run1"}}},
		Status: domain.SummaryStale, InputHash: domain.Ptr("old"), SourceSeq: n, GeneratedAt: domain.Ptr(e.now.Add(-time.Hour))}))
	e.op(domain.OpTaskCreate, "unrelated", map[string]any{"title": "x"}) // seq 3, not relevant
	e.setRunStatus("run1", domain.RunRunning)                            // seq 4
	e.setRunStatus("run1", domain.RunSucceeded)                          // seq 5
	e.regen(agentKey("run1"))

	in := decodeInput(t, e.prov.last(t))
	if in.Previous == nil || in.Previous.Headline != "Old headline" || len(in.Previous.Bullets) != 1 {
		t.Fatalf("previous = %+v", in.Previous)
	}
	var seqs []int64
	for _, o := range in.Ops {
		seqs = append(seqs, o.Seq)
	}
	if fmt.Sprint(seqs) != "[4 5]" {
		t.Fatalf("op seqs = %v", seqs)
	}
	if got := e.summary(agentKey("run1")).SourceSeq; got != 5 {
		t.Fatalf("source seq = %d", got)
	}
	raw := string(e.prov.last(t).Input)
	if strings.Contains(raw, "ana@example.com") || !strings.Contains(raw, "Ana Gómez") {
		t.Fatalf("input must name people by display name, never email: %s", raw)
	}
}

func TestRegenerateCapsOps(t *testing.T) {
	e := newEnv(t, false)
	e.run("run1", domain.RunRunning, "feat/a", e.now) // seq 1
	var last int64
	for i := 0; i < 249; i++ {
		last = e.op(domain.OpAgentRunUpdate, "run1", map[string]any{"status": "running"})
	}
	e.regen(agentKey("run1"))
	in := decodeInput(t, e.prov.last(t))
	if len(in.Ops) != maxInputOps || maxInputOps != 200 {
		t.Fatalf("ops = %d", len(in.Ops))
	}
	if in.Ops[0].Seq != last-199 || in.Ops[199].Seq != last {
		t.Fatalf("ops window = %d..%d, last %d", in.Ops[0].Seq, in.Ops[199].Seq, last)
	}
	if got := e.summary(agentKey("run1")).SourceSeq; got != last {
		t.Fatalf("source seq = %d, want %d", got, last)
	}
}

func TestRegenerateProviderError(t *testing.T) {
	e := newEnv(t, false)
	e.run("run1", domain.RunRunning, "feat/a", e.now)
	e.regen(agentKey("run1"))
	good := e.summary(agentKey("run1"))

	e.now = e.now.Add(time.Minute)
	e.setRunStatus("run1", domain.RunPaused)
	e.prov.FailNext(errors.New("provider down"))
	if !e.regen(agentKey("run1")) {
		t.Fatal("failure is a status change")
	}
	s := e.summary(agentKey("run1"))
	if s.Status != domain.SummaryFailed || !strings.Contains(domain.Deref(s.Error), "provider down") {
		t.Fatalf("summary = %+v", s)
	}
	if s.Headline != good.Headline || len(s.Bullets) != len(good.Bullets) || s.GeneratedAt == nil || !s.GeneratedAt.Equal(*good.GeneratedAt) {
		t.Fatalf("previous version not kept: %+v vs %+v", s, good)
	}
	if s.SourceSeq != good.SourceSeq || domain.Deref(s.InputHash) != domain.Deref(good.InputHash) {
		t.Fatalf("failure consumed input: %+v", s)
	}
}

func TestTeamUsesOnlyChildSummaries(t *testing.T) {
	e := newEnv(t, false)
	e.apply(func(tx store.Tx) error {
		if err := tx.PutTask(bg, &domain.Task{ID: "t1", WorkspaceID: ws, Seq: 1, Title: "Login", Status: domain.TaskInProgress,
			Branch: domain.Ptr("feat/a"), CreatedBy: "u1", CreatedAt: e.now, UpdatedAt: e.now}); err != nil {
			return err
		}
		if err := tx.PutThread(bg, &domain.Thread{ID: "th1", WorkspaceID: ws, Kind: domain.ThreadTask, SubjectID: domain.Ptr("t1"),
			Visibility: domain.VisibilityTeam, CreatedBy: "u1", CreatedAt: e.now, UpdatedAt: e.now}); err != nil {
			return err
		}
		return tx.PutMessage(bg, &domain.Message{ID: "m1", ThreadID: "th1", AuthorID: "u1", AuthorKind: domain.ActorUser,
			Body: "secret message body xyz", CreatedAt: e.now})
	})
	e.op(domain.OpMessageCreate, "m1", map[string]any{"threadId": "th1", "body": "secret message body xyz"})
	e.regen(branchKey("feat/a"))
	if !strings.Contains(string(e.prov.last(t).Input), "secret message body xyz") {
		t.Fatal("branch input should carry the task thread's messages")
	}
	branch := e.summary(branchKey("feat/a"))

	e.regen(teamKey)
	raw := string(e.prov.last(t).Input)
	if e.prov.last(t).Scope != domain.SummaryScopeTeam {
		t.Fatal("last call is not the team")
	}
	if strings.Contains(raw, "secret message body xyz") || strings.Contains(raw, "Login") {
		t.Fatalf("team input reads raw facts: %s", raw)
	}
	var in teamInput
	if err := json.Unmarshal([]byte(raw), &in); err != nil {
		t.Fatal(err)
	}
	if len(in.Summaries) != 1 || in.Summaries[0].Headline != branch.Headline || in.Summaries[0].SubjectID != "feat/a" {
		t.Fatalf("team summaries = %+v", in.Summaries)
	}
}

func TestTeamAddsMissingWaitingAgent(t *testing.T) {
	e := newEnv(t, false)
	e.run("run1", domain.RunPaused, "feat/a", e.now.Add(-5*time.Minute))
	e.run("run2", domain.RunFailed, "feat/b", e.now.Add(-time.Minute))
	e.regen(teamKey)
	items, err := e.st.ListOpenAttention(bg, ws)
	e.must(err)
	got := map[string]domain.AttentionItem{}
	for _, it := range items {
		got[string(it.Kind)+"|"+it.Source.ID] = it
	}
	w, ok := got["agent_waiting|run1"]
	if !ok || w.Reason != "Agent is waiting for input" || w.Severity != domain.SeverityHigh || w.Source.Type != domain.SourceAgentRun {
		t.Fatalf("items = %+v", items)
	}
	b, ok := got["agent_blocked|run2"]
	if !ok || b.Reason != "Agent exited with an error" || b.Severity != domain.SeverityHigh {
		t.Fatalf("items = %+v", items)
	}
	if len(items) != 2 {
		t.Fatalf("items = %+v", items)
	}
	if s := e.summary(teamKey); s.Status != domain.SummaryFresh {
		t.Fatalf("team = %+v", s)
	}
}

func TestTeamResolvesAttention(t *testing.T) {
	e := newEnv(t, false)
	e.run("run1", domain.RunPaused, "feat/a", e.now.Add(-5*time.Minute))
	e.regen(agentKey("run1"))
	e.regen(teamKey)
	if items, _ := e.st.ListOpenAttention(bg, ws); len(items) != 1 {
		t.Fatalf("open = %+v", items)
	}
	e.setRunStatus("run1", domain.RunRunning)
	e.regen(teamKey)
	if items, _ := e.st.ListOpenAttention(bg, ws); len(items) != 0 {
		t.Fatalf("still open = %+v", items)
	}
	if e.prov.Calls() != 3 {
		t.Fatalf("calls = %d", e.prov.Calls())
	}
}

func TestTeamNoActivityNoCall(t *testing.T) {
	e := newEnv(t, false)
	// A child that never generated does not count.
	e.mustMark(agentKey("run9"), e.now)
	o, err := e.svc.Regenerate(bg, ws, teamKey)
	if err != nil || o.StatusChanged || o.ContentChanged {
		t.Fatalf("outcome=%+v err=%v", o, err)
	}
	if e.prov.Calls() != 0 {
		t.Fatalf("calls = %d", e.prov.Calls())
	}
	if _, err := e.st.GetSummary(bg, ws, teamKey); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("team saved: %v", err)
	}
	if len(e.saved) != 0 {
		t.Fatalf("OnSaved = %+v", e.saved)
	}
}

func TestBranchInputExcludesPrivateThread(t *testing.T) {
	e := newEnv(t, false)
	e.apply(func(tx store.Tx) error {
		for i, th := range []struct {
			id, task string
			vis      domain.ThreadVisibility
		}{{"th-team", "t1", domain.VisibilityTeam}, {"th-private", "t2", domain.VisibilityPrivate}} {
			if err := tx.PutTask(bg, &domain.Task{ID: th.task, WorkspaceID: ws, Seq: i + 1, Title: th.task, Status: domain.TaskInProgress,
				Branch: domain.Ptr("feat/a"), CreatedBy: "u1", CreatedAt: e.now, UpdatedAt: e.now}); err != nil {
				return err
			}
			if err := tx.PutThread(bg, &domain.Thread{ID: th.id, WorkspaceID: ws, Kind: domain.ThreadTask, SubjectID: domain.Ptr(th.task),
				Visibility: th.vis, CreatedBy: "u1", CreatedAt: e.now, UpdatedAt: e.now}); err != nil {
				return err
			}
		}
		if err := tx.PutMessage(bg, &domain.Message{ID: "m-team", ThreadID: "th-team", AuthorID: "u1", AuthorKind: domain.ActorUser,
			Body: "public words", CreatedAt: e.now}); err != nil {
			return err
		}
		return tx.PutMessage(bg, &domain.Message{ID: "m-private", ThreadID: "th-private", AuthorID: "u1", AuthorKind: domain.ActorUser,
			Body: "private words", CreatedAt: e.now})
	})
	e.op(domain.OpMessageCreate, "m-team", map[string]any{"threadId": "th-team", "body": "public words"})
	e.op(domain.OpMessageCreate, "m-private", map[string]any{"threadId": "th-private", "body": "private words"})
	e.op(domain.OpMessageUpdate, "m-private", map[string]any{"body": "private edit"})
	e.regen(branchKey("feat/a"))
	raw := string(e.prov.last(t).Input)
	if !strings.Contains(raw, "public words") {
		t.Fatalf("team thread message missing: %s", raw)
	}
	if strings.Contains(raw, "private words") || strings.Contains(raw, "private edit") {
		t.Fatalf("private thread reached the model: %s", raw)
	}
}

func TestBranchInputExcludesThreadMadePrivate(t *testing.T) {
	e := newEnv(t, false)
	e.apply(func(tx store.Tx) error {
		if err := tx.PutTask(bg, &domain.Task{ID: "t1", WorkspaceID: ws, Seq: 1, Title: "Login", Status: domain.TaskInProgress,
			Branch: domain.Ptr("feat/a"), CreatedBy: "u1", CreatedAt: e.now, UpdatedAt: e.now}); err != nil {
			return err
		}
		return tx.PutThread(bg, &domain.Thread{ID: "th1", WorkspaceID: ws, Kind: domain.ThreadTask, SubjectID: domain.Ptr("t1"),
			Visibility: domain.VisibilityTeam, CreatedBy: "u1", CreatedAt: e.now, UpdatedAt: e.now})
	})
	e.op(domain.OpThreadCreate, "th1", map[string]any{"kind": "task", "subjectId": "t1", "visibility": "team"})
	e.op(domain.OpMessageCreate, "m1", map[string]any{"threadId": "th1", "body": "said before going private"})
	e.apply(func(tx store.Tx) error {
		if err := tx.PutMessage(bg, &domain.Message{ID: "m1", ThreadID: "th1", AuthorID: "u1", AuthorKind: domain.ActorUser,
			Body: "said before going private", CreatedAt: e.now}); err != nil {
			return err
		}
		th, err := tx.GetThread(bg, "th1")
		if err != nil {
			return err
		}
		th.Visibility = domain.VisibilityPrivate
		return tx.PutThread(bg, th)
	})
	e.op(domain.OpThreadUpdate, "th1", map[string]any{"visibility": "private"})
	e.regen(branchKey("feat/a"))
	if raw := string(e.prov.last(t).Input); strings.Contains(raw, "said before going private") {
		t.Fatalf("message of a thread made private reached the model: %s", raw)
	}
}

func TestOpRingKeepsLast(t *testing.T) {
	for _, n := range []int{0, 1, maxInputOps, maxInputOps + 1, 2*maxInputOps + 7} {
		r := newOpRing(maxInputOps)
		for i := 1; i <= n; i++ {
			r.add(domain.Op{Seq: int64(i)})
		}
		got := r.ops()
		want := n
		if want > maxInputOps {
			want = maxInputOps
		}
		if len(got) != want || cap(r.buf) != maxInputOps {
			t.Fatalf("n=%d: len=%d cap=%d", n, len(got), cap(r.buf))
		}
		for i, op := range got {
			if op.Seq != int64(n-want+i+1) {
				t.Fatalf("n=%d: ops[%d].seq = %d", n, i, op.Seq)
			}
		}
	}
}

// The team input carries only current subjects: runs running, paused or failed or
// finished within 24 h; branches with an open task or PR or activity within 7 days.
func TestTeamInputOnlyCurrentSubjects(t *testing.T) {
	e := newEnv(t, false)
	old := e.now.Add(-10 * 24 * time.Hour)
	e.apply(func(tx store.Tx) error {
		runs := []domain.AgentRun{
			{ID: "r-running", Status: domain.RunRunning, UpdatedAt: old},
			{ID: "r-paused", Status: domain.RunPaused, UpdatedAt: old},
			{ID: "r-failed", Status: domain.RunFailed, UpdatedAt: old},
			{ID: "r-recent", Status: domain.RunSucceeded, FinishedAt: domain.Ptr(e.now.Add(-time.Hour)), UpdatedAt: e.now.Add(-time.Hour)},
			{ID: "r-old", Status: domain.RunSucceeded, FinishedAt: domain.Ptr(e.now.Add(-25 * time.Hour)), UpdatedAt: e.now.Add(-25 * time.Hour)},
			{ID: "r-cancelled", Status: domain.RunCancelled, FinishedAt: domain.Ptr(e.now.Add(-48 * time.Hour)), UpdatedAt: e.now.Add(-48 * time.Hour)},
		}
		for i := range runs {
			runs[i].WorkspaceID, runs[i].CreatedAt = ws, old
			if err := tx.PutAgentRun(bg, &runs[i]); err != nil {
				return err
			}
		}
		tasks := []domain.Task{
			{ID: "t-open", Seq: 1, Status: domain.TaskBacklog, Branch: domain.Ptr("feat/open-task"), UpdatedAt: old},
			{ID: "t-done-recent", Seq: 2, Status: domain.TaskCompleted, Branch: domain.Ptr("feat/recent"), UpdatedAt: e.now.Add(-6 * 24 * time.Hour)},
			{ID: "t-done-old", Seq: 3, Status: domain.TaskCompleted, Branch: domain.Ptr("feat/old"), UpdatedAt: old},
			{ID: "t-pr", Seq: 4, Status: domain.TaskCompleted, Branch: domain.Ptr("feat/open-pr"), UpdatedAt: old},
		}
		for i := range tasks {
			tasks[i].WorkspaceID, tasks[i].Title, tasks[i].CreatedBy, tasks[i].CreatedAt = ws, "T", "u1", old
			if err := tx.PutTask(bg, &tasks[i]); err != nil {
				return err
			}
		}
		return tx.PutPullRequest(bg, &domain.PullRequest{ID: "pr1", WorkspaceID: ws, Number: 1, Title: "PR", Branch: "feat/open-pr",
			Base: "main", State: domain.PrOpen, AuthorID: "u1", CreatedAt: old, UpdatedAt: old})
	})
	gen := e.now.Add(-time.Minute)
	put := func(key store.SummaryKey) {
		e.must(e.st.PutSummary(bg, &domain.Summary{ID: "s-" + key.SubjectID, WorkspaceID: ws, Scope: key.Scope, SubjectID: key.SubjectID,
			Headline: "H " + key.SubjectID, Status: domain.SummaryFresh, GeneratedAt: &gen}))
	}
	for _, id := range []string{"r-running", "r-paused", "r-failed", "r-recent", "r-old", "r-cancelled", "r-missing"} {
		put(agentKey(id))
	}
	for _, b := range []string{"feat/open-task", "feat/recent", "feat/old", "feat/open-pr", "feat/gone"} {
		put(branchKey(b))
	}

	e.regen(teamKey)
	var in teamInput
	if err := json.Unmarshal(e.prov.last(t).Input, &in); err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, s := range in.Summaries {
		got = append(got, s.SubjectID)
	}
	want := "feat/open-pr feat/open-task feat/recent r-failed r-paused r-recent r-running"
	sort.Strings(got)
	if strings.Join(got, " ") != want {
		t.Fatalf("team summaries = %v, want %s", got, want)
	}
	// Stored rows stay.
	all, err := e.st.ListSummaries(bg, ws)
	e.must(err)
	if len(all) != 13 {
		t.Fatalf("stored summaries = %d", len(all))
	}
}
