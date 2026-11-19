// Package syncsvc keeps one workspace of the local store in sync with the server: it
// serves the snapshot from disk, streams live ops over the WebSocket into the store and
// out as bridge events, and recovers from drops with backoff. It never applies ops;
// the frontend does (shared/api.md, docs/specs/desktop-local-first.md).
package syncsvc

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"sync"
	"time"

	"github.com/frannpineroo/teamup/desktop/internal/localstore"
)

// Bridge event names, as frontend/src/client/bridgeClient.ts listens for them.
const (
	EventOps      = "teamup:ops"
	EventPresence = "teamup:presence"
	EventTyping   = "teamup:typing"
	EventStatus   = "teamup:status"
	EventSummary  = "teamup:summary"
)

// API is the slice of auth.Client the sync loop uses.
type API interface {
	AccessToken(ctx context.Context) (string, error)
	Invalidate()
	Do(ctx context.Context, method, path string, body, out any) error
}

// Emitter delivers bridge events (teamup:ops, teamup:presence, teamup:typing, teamup:status).
type Emitter interface{ Emit(name string, data any) }

// Status is the teamup:status payload.
type Status struct {
	Status string `json:"status"` // offline | connecting | syncing | live | error
	Detail string `json:"detail,omitempty"`
	Resync bool   `json:"resync,omitempty"`
	// Revoked: the server ended this user's access to the workspace; sync has stopped.
	Revoked bool `json:"revoked,omitempty"`
}

type Config struct {
	WorkspaceID string
	ServerURL   string // http(s) base; the stream uses the ws(s) equivalent
	ClientID    string // device id
	Store       localstore.Store
	API         API
	Emit        Emitter
	Backoff     *Backoff
	Sleep       func(ctx context.Context, d time.Duration) error // nil: time-based
	Heartbeat   time.Duration                                    // 0: 5 s
	CompactAt   int                                              // 0: 1000
	// OnSignedOut is called once, on the loop's goroutine, when the stream or the outbox
	// stops because the session was rejected. It must not block on Stop.
	OnSignedOut func()
}

// Workspace syncs one workspace. Its zero value is not usable; call New.
type Workspace struct {
	cfg Config

	ctx    context.Context
	cancel context.CancelFunc
	done   chan struct{}
	kick   chan struct{} // Mutate wakes the drainer

	signedOutOnce sync.Once

	mu       sync.Mutex
	started  bool
	stopped  bool
	live     *conn          // the stream after welcome, nil otherwise
	presence map[string]any // last published presence frame, resent as a heartbeat
	features Features       // from the last welcome
}

// Features is the server's welcome.features (shared/api.md): which optional features it has.
type Features struct {
	Summaries       bool `json:"summaries"`
	SummarySendCode bool `json:"summarySendCode"`
}

// Features returns what the last welcome announced; all off before the first one.
func (w *Workspace) Features() Features {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.features
}

// setFeatures keeps a welcome's features; a welcome without them means all off.
func (w *Workspace) setFeatures(f *Features) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.features = Features{}
	if f != nil {
		w.features = *f
	}
}

func New(cfg Config) *Workspace {
	if cfg.Backoff == nil {
		cfg.Backoff = &Backoff{Min: time.Second, Max: 30 * time.Second}
	}
	if cfg.Sleep == nil {
		cfg.Sleep = sleep
	}
	if cfg.Heartbeat <= 0 {
		cfg.Heartbeat = 5 * time.Second
	}
	if cfg.CompactAt <= 0 {
		cfg.CompactAt = 1000
	}
	ctx, cancel := context.WithCancel(context.Background())
	return &Workspace{cfg: cfg, ctx: ctx, cancel: cancel, done: make(chan struct{}), kick: make(chan struct{}, 1)}
}

// Snapshot returns the local snapshot when there is one, even a stale one: Resume brings
// it up to date. With nothing on disk it fetches, stores and returns the server's.
func (w *Workspace) Snapshot(ctx context.Context) (json.RawMessage, error) {
	local, ok, err := w.cfg.Store.Snapshot(ctx, w.cfg.WorkspaceID)
	if err != nil {
		return nil, err
	}
	if ok {
		return local.Body, nil
	}
	return w.fetchSnapshot(ctx)
}

// Resume replays what the frontend is missing, then starts the sync loop once:
// first the stored server ops after lastSeq, then the outbox, so optimistic ops
// survive a restart. After Stop it does nothing.
func (w *Workspace) Resume(ctx context.Context, lastSeq int64) error {
	w.mu.Lock()
	stopped := w.stopped
	w.mu.Unlock()
	if stopped {
		return nil
	}
	if err := w.replay(ctx, lastSeq); err != nil {
		return err
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.started || w.stopped {
		return nil
	}
	w.started = true
	go func() {
		defer close(w.done)
		w.run(w.ctx)
	}()
	return nil
}

// Stop ends the sync loop and waits for it to exit.
// signedOut reports a rejected session: a status for the frontend and, once, OnSignedOut.
func (w *Workspace) signedOut() {
	w.status(Status{Status: "error", Detail: "signed out"})
	if w.cfg.OnSignedOut != nil {
		w.signedOutOnce.Do(w.cfg.OnSignedOut)
	}
}

func (w *Workspace) Stop() {
	w.mu.Lock()
	if w.stopped {
		w.mu.Unlock()
		return
	}
	w.stopped = true
	started := w.started
	w.mu.Unlock()
	w.cancel()
	if started {
		<-w.done
	}
}

func (w *Workspace) replay(ctx context.Context, lastSeq int64) error {
	stored, err := w.cfg.Store.OpsSince(ctx, w.cfg.WorkspaceID, lastSeq)
	if err != nil {
		return err
	}
	if len(stored) > 0 {
		ops := make([]json.RawMessage, len(stored))
		for i, op := range stored {
			ops[i] = op.Body
		}
		w.cfg.Emit.Emit(EventOps, ops)
	}
	pending, err := w.cfg.Store.Outbox(ctx, w.cfg.WorkspaceID, 0)
	if err != nil {
		return err
	}
	if len(pending) > 0 {
		ops := make([]json.RawMessage, len(pending))
		for i, op := range pending {
			ops[i] = op.Body
		}
		w.cfg.Emit.Emit(EventOps, ops)
	}
	return nil
}

// PublishPresence remembers p as this device's presence and sends it now if connected;
// the loop resends it every Heartbeat. Offline it is only remembered.
func (w *Workspace) PublishPresence(p json.RawMessage) {
	var frame map[string]any
	if err := json.Unmarshal(p, &frame); err != nil || frame == nil {
		return
	}
	frame["type"] = "presence"
	w.mu.Lock()
	w.presence = frame
	c := w.live
	w.mu.Unlock()
	if c != nil {
		w.sendNow(c, frame)
	}
}

// Typing tells the server this device is typing in threadID. Offline it is dropped:
// a typing indicator is only worth anything right now.
func (w *Workspace) Typing(threadID string) {
	w.mu.Lock()
	c := w.live
	w.mu.Unlock()
	if c != nil {
		w.sendNow(c, map[string]any{"type": "typing", "threadId": threadID})
	}
}

// sendNow writes an ephemeral frame without making the caller wait on a slow socket.
func (w *Workspace) sendNow(c *conn, v any) {
	ctx, cancel := context.WithTimeout(w.ctx, ephemeralTimeout)
	defer cancel()
	_ = c.write(ctx, v)
}

func (w *Workspace) setLive(c *conn) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.live = c
}

func (w *Workspace) clearLive(c *conn) {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.live == c {
		w.live = nil
	}
}

func (w *Workspace) lastPresence() map[string]any {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.presence
}

// fetchSnapshot replaces the local snapshot with the server's and returns it.
// Refresh refetches the snapshot after a change that does not travel as an op (agents,
// memberships) and tells the frontend to reload it.
func (w *Workspace) Refresh(ctx context.Context) error {
	if _, err := w.fetchSnapshot(ctx); err != nil {
		return err
	}
	w.status(Status{Status: "syncing", Resync: true})
	w.status(Status{Status: "live"})
	return nil
}

func (w *Workspace) fetchSnapshot(ctx context.Context) (json.RawMessage, error) {
	var body json.RawMessage
	if err := w.cfg.API.Do(ctx, http.MethodGet, "/v1/workspaces/"+w.cfg.WorkspaceID+"/snapshot", nil, &body); err != nil {
		return nil, err
	}
	var head struct {
		Seq int64 `json:"seq"`
	}
	if err := json.Unmarshal(body, &head); err != nil {
		return nil, fmt.Errorf("syncsvc: snapshot without seq: %w", err)
	}
	snap := localstore.Snapshot{Seq: head.Seq, Body: body, FetchedAt: time.Now().UTC()}
	if err := w.cfg.Store.ReplaceSnapshot(ctx, w.cfg.WorkspaceID, snap); err != nil {
		return nil, err
	}
	return body, nil
}

func (w *Workspace) status(s Status) { w.cfg.Emit.Emit(EventStatus, s) }

func sleep(ctx context.Context, d time.Duration) error {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-t.C:
		return nil
	}
}
