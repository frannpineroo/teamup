package summaries

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"sync"
	"time"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/store"
)

// Clock is the time source of the Scheduler; tests replace it.
type Clock interface {
	Now() time.Time
	AfterFunc(d time.Duration, f func()) Timer
}

type Timer interface {
	Stop() bool
}

// SystemClock is the real Clock.
var SystemClock Clock = systemClock{}

type systemClock struct{}

func (systemClock) Now() time.Time { return time.Now().UTC() }

func (systemClock) AfterFunc(d time.Duration, f func()) Timer { return time.AfterFunc(d, f) }

// maxProviderCalls caps the model calls running at once across the server.
const maxProviderCalls = 2

type schedKey struct {
	ws  string
	key store.SummaryKey
}

// pending is one summary waiting to regenerate: first is the first event of its dirty
// window, which bounds the wait at maxWait.
// gen counts arms, so a timer that fired but lost the race with a re-arm is ignored.
type pending struct {
	first time.Time
	timer Timer
	gen   int
}

// Scheduler marks summaries stale as ops are applied and regenerates each one once,
// debounce after its last event and at most maxWait after its first.
type Scheduler struct {
	svc      *Service
	st       store.Store
	clock    Clock
	debounce time.Duration
	maxWait  time.Duration

	// OnStale is called after summaries are marked stale. Nil is fine.
	OnStale func(workspaceID string, keys []store.SummaryKey)

	sem     chan struct{}
	started chan struct{}

	mu      sync.Mutex
	idleC   *sync.Cond
	ctx     context.Context
	closed  bool
	pending map[schedKey]*pending
	// lastStatus is the last agent run status seen in an op, to tell a status change
	// from another update. A run missing here counts as changed.
	lastStatus map[string]domain.AgentRunStatus
	wsLocks    map[string]chan struct{}
	inflight   int
	// wakes is each workspace's armed signal wake-up: the next time a signal crosses its
	// threshold, when the team must regenerate although no op arrived.
	wakes map[string]*wake
	// backfilled holds the workspaces whose initial generation was already requested by
	// this process.
	backfilled map[string]bool
}

type wake struct {
	timer Timer
}

func NewScheduler(svc *Service, st store.Store, clock Clock, debounce, maxWait time.Duration) *Scheduler {
	s := &Scheduler{svc: svc, st: st, clock: clock, debounce: debounce, maxWait: maxWait,
		sem: make(chan struct{}, maxProviderCalls), started: make(chan struct{}), ctx: context.Background(),
		pending: map[schedKey]*pending{}, lastStatus: map[string]domain.AgentRunStatus{}, wsLocks: map[string]chan struct{}{},
		wakes: map[string]*wake{}, backfilled: map[string]bool{}}
	s.idleC = sync.NewCond(&s.mu)
	return s
}

// Notify takes the ops of a committed batch. It only reads payloads on the caller's
// goroutine; the store work runs in the background.
func (s *Scheduler) Notify(workspaceID string, applied []domain.Op) {
	var relevant []domain.Op
	now := map[string]bool{} // agent runs whose status changed
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return
	}
	for _, op := range applied {
		if !marksSummaries(op.Op) {
			continue
		}
		relevant = append(relevant, op)
		switch op.Op {
		case domain.OpAgentRunStart:
			s.lastStatus[op.EntityID] = domain.RunRunning
		case domain.OpAgentRunUpdate:
			var p struct {
				Status domain.AgentRunStatus `json:"status"`
			}
			if json.Unmarshal(op.Payload, &p) == nil && p.Status != "" {
				if prev, ok := s.lastStatus[op.EntityID]; !ok || prev != p.Status {
					now[op.EntityID] = true
				}
				s.lastStatus[op.EntityID] = p.Status
			}
		}
	}
	if len(relevant) == 0 {
		s.mu.Unlock()
		return
	}
	s.inflight++
	ctx := s.ctx
	s.mu.Unlock()

	go func() {
		defer s.done()
		s.mark(ctx, workspaceID, relevant, now)
	}()
}

// Backfill generates the first summaries of a workspace that has history but no team
// summary, so a project shows something from its first open instead of waiting for new
// ops. It runs once per workspace per process, in the background. The cost is one batch
// of generations per project: the stale team row it creates makes the next call (also
// after a restart) find a team summary and stop, so it happens once per project ever.
func (s *Scheduler) Backfill(workspaceID string) {
	s.mu.Lock()
	if s.closed || s.backfilled[workspaceID] {
		s.mu.Unlock()
		return
	}
	s.backfilled[workspaceID] = true
	s.inflight++
	ctx := s.ctx
	s.mu.Unlock()

	go func() {
		defer s.done()
		s.backfill(ctx, workspaceID)
	}()
}

func (s *Scheduler) backfill(ctx context.Context, ws string) {
	log := s.svc.d.Log
	// A transient store error lets a later read try again.
	retry := func() {
		s.mu.Lock()
		delete(s.backfilled, ws)
		s.mu.Unlock()
	}
	team := store.SummaryKey{Scope: domain.SummaryScopeTeam, SubjectID: ws}
	if _, err := s.st.GetSummary(ctx, ws, team); err == nil {
		return
	} else if !errors.Is(err, store.ErrNotFound) {
		log.Warn("summary: backfill: read team", "workspace", ws, "error", err)
		retry()
		return
	}
	runs, err := s.st.ListAgentRuns(ctx, ws)
	if err != nil {
		log.Warn("summary: backfill: list runs", "workspace", ws, "error", err)
		retry()
		return
	}
	facts, err := s.st.SummaryFacts(ctx, ws)
	if err != nil {
		log.Warn("summary: backfill: read facts", "workspace", ws, "error", err)
		retry()
		return
	}
	now := s.clock.Now()
	subjects := Current(runs, facts, now).Keys()
	keys := append(append([]store.SummaryKey{}, subjects...), team)
	changed, err := s.st.MarkSummariesStale(ctx, ws, keys, now)
	if err != nil {
		log.Warn("summary: backfill: mark stale", "workspace", ws, "error", err)
		retry()
		return
	}
	if s.OnStale != nil && len(changed) > 0 {
		s.OnStale(ws, changed)
	}
	for _, k := range subjects {
		s.schedule(ws, k, false)
	}
	// With subjects, the team regenerates through the cascade once they change.
	if len(subjects) == 0 {
		s.schedule(ws, team, false)
	}
}

// marksSummaries reports whether an op kind can mark a summary (spec "Desactualizado").
func marksSummaries(k domain.OpKind) bool {
	op := string(k)
	for _, p := range []string{"agent.run.", "task.", "checklist.", "message.", "pr."} {
		if strings.HasPrefix(op, p) {
			return true
		}
	}
	return k == domain.OpReviewDecide || k == domain.OpGitPush
}

func (s *Scheduler) mark(ctx context.Context, ws string, ops []domain.Op, now map[string]bool) {
	log := s.svc.d.Log
	facts, err := s.st.SummaryFacts(ctx, ws)
	if err != nil {
		log.Warn("summary: read facts", "workspace", ws, "error", err)
		return
	}
	runs, err := s.st.ListAgentRuns(ctx, ws)
	if err != nil {
		log.Warn("summary: list runs", "workspace", ws, "error", err)
		return
	}
	keys := AffectedKeys(facts, runs, ops)
	if len(keys) == 0 {
		return
	}
	changed, err := s.st.MarkSummariesStale(ctx, ws, keys, s.clock.Now())
	if err != nil {
		log.Warn("summary: mark stale", "workspace", ws, "error", err)
		return
	}
	if s.OnStale != nil && len(changed) > 0 {
		s.OnStale(ws, changed)
	}
	for _, k := range keys {
		s.schedule(ws, k, k.Scope == domain.SummaryScopeAgent && now[k.SubjectID])
	}
}

// schedule (re)arms key's timer; immediate regenerates it now.
func (s *Scheduler) schedule(ws string, key store.SummaryKey, immediate bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return
	}
	k := schedKey{ws, key}
	p := s.pending[k]
	if p != nil {
		p.timer.Stop()
	}
	if immediate {
		delete(s.pending, k)
		s.startLocked(k)
		return
	}
	now := s.clock.Now()
	if p == nil {
		p = &pending{first: now}
		s.pending[k] = p
	}
	wait := s.debounce
	if limit := p.first.Add(s.maxWait).Sub(now); limit < wait {
		wait = max(limit, 0)
	}
	p.gen++
	gen := p.gen
	p.timer = s.clock.AfterFunc(wait, func() { s.fire(k, p, gen) })
}

// fire runs when p's timer expires; a timer replaced meanwhile does nothing.
func (s *Scheduler) fire(k schedKey, p *pending, gen int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed || s.pending[k] != p || p.gen != gen {
		return
	}
	delete(s.pending, k)
	s.startLocked(k)
}

func (s *Scheduler) startLocked(k schedKey) {
	s.inflight++
	ctx := s.ctx
	go func() {
		defer s.done()
		s.regenerate(ctx, k)
	}()
}

func (s *Scheduler) regenerate(ctx context.Context, k schedKey) {
	lock := s.wsLock(k.ws)
	select {
	case lock <- struct{}{}:
	case <-ctx.Done():
		return
	}
	defer func() { <-lock }()
	select {
	case s.sem <- struct{}{}:
	case <-ctx.Done():
		return
	}
	o, err := s.svc.Regenerate(ctx, k.ws, k.key)
	<-s.sem
	if err != nil {
		s.svc.d.Log.Warn("summary: regenerate", "workspace", k.ws, "scope", k.key.Scope, "subject", k.key.SubjectID, "error", err)
	}
	if k.key.Scope == domain.SummaryScopeTeam {
		if err == nil {
			s.armWake(ctx, k.ws)
		}
	} else if o.ContentChanged || s.teamUnwritten(ctx, k.ws) {
		s.markTeam(ctx, k.ws)
	}
}

// teamUnwritten reports whether the team row is stale and was never generated, as left by
// Backfill. Whatever happens to the subjects (failed, unchanged), the team must run once
// so the card does not stay on "Writing the first summary…".
func (s *Scheduler) teamUnwritten(ctx context.Context, ws string) bool {
	sum, err := s.st.GetSummary(ctx, ws, store.SummaryKey{Scope: domain.SummaryScopeTeam, SubjectID: ws})
	return err == nil && sum.Status == domain.SummaryStale && sum.GeneratedAt == nil
}

// armWake replaces ws's wake-up with one at the next signal threshold, if any. When it
// fires the team is marked stale and scheduled like any other change; the input hash
// keeps that free when the signals did not change.
func (s *Scheduler) armWake(ctx context.Context, ws string) {
	runs, err := s.st.ListAgentRuns(ctx, ws)
	if err != nil {
		s.svc.d.Log.Warn("summary: wake: list runs", "workspace", ws, "error", err)
		return
	}
	facts, err := s.st.SummaryFacts(ctx, ws)
	if err != nil {
		s.svc.d.Log.Warn("summary: wake: read facts", "workspace", ws, "error", err)
		return
	}
	now := s.clock.Now()
	at, ok := nextSignalAt(runs, facts, now)

	s.mu.Lock()
	defer s.mu.Unlock()
	if old := s.wakes[ws]; old != nil {
		old.timer.Stop()
		delete(s.wakes, ws)
	}
	if s.closed || !ok {
		return
	}
	w := &wake{}
	w.timer = s.clock.AfterFunc(at.Sub(now), func() { s.fireWake(ws, w) })
	s.wakes[ws] = w
}

// fireWake runs when w's timer expires; a wake-up replaced meanwhile does nothing.
func (s *Scheduler) fireWake(ws string, w *wake) {
	s.mu.Lock()
	if s.closed || s.wakes[ws] != w {
		s.mu.Unlock()
		return
	}
	delete(s.wakes, ws)
	s.inflight++
	ctx := s.ctx
	s.mu.Unlock()
	go func() {
		defer s.done()
		s.markTeam(ctx, ws)
	}()
}

// markTeam marks the team stale, so a restart resumes it, and schedules it.
func (s *Scheduler) markTeam(ctx context.Context, ws string) {
	team := []store.SummaryKey{{Scope: domain.SummaryScopeTeam, SubjectID: ws}}
	changed, err := s.st.MarkSummariesStale(ctx, ws, team, s.clock.Now())
	if err != nil {
		s.svc.d.Log.Warn("summary: mark team stale", "workspace", ws, "error", err)
		return
	}
	if s.OnStale != nil && len(changed) > 0 {
		s.OnStale(ws, changed)
	}
	s.schedule(ws, team[0], false)
}

func (s *Scheduler) wsLock(ws string) chan struct{} {
	s.mu.Lock()
	defer s.mu.Unlock()
	l := s.wsLocks[ws]
	if l == nil {
		l = make(chan struct{}, 1)
		s.wsLocks[ws] = l
	}
	return l
}

func (s *Scheduler) done() {
	s.mu.Lock()
	s.inflight--
	if s.inflight == 0 {
		s.idleC.Broadcast()
	}
	s.mu.Unlock()
}

// idle waits until no marking or regeneration is running.
func (s *Scheduler) idle() {
	s.mu.Lock()
	defer s.mu.Unlock()
	for s.inflight > 0 {
		s.idleC.Wait()
	}
}

// Run schedules the summaries left stale by a previous process, then blocks until ctx
// is done. On return no timer is armed and no regeneration is running.
func (s *Scheduler) Run(ctx context.Context) error {
	s.mu.Lock()
	s.ctx = ctx
	s.mu.Unlock()

	stale, err := s.st.ListStaleSummaries(ctx)
	if err != nil {
		s.svc.d.Log.Warn("summary: list stale", "error", err)
	}
	for _, sum := range stale {
		s.schedule(sum.WorkspaceID, store.SummaryKey{Scope: sum.Scope, SubjectID: sum.SubjectID}, false)
	}
	close(s.started)

	<-ctx.Done()
	s.mu.Lock()
	s.closed = true
	for k, p := range s.pending {
		p.timer.Stop()
		delete(s.pending, k)
	}
	for ws, w := range s.wakes {
		w.timer.Stop()
		delete(s.wakes, ws)
	}
	s.mu.Unlock()
	s.idle()
	return nil
}
