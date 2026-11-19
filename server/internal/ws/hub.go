package ws

import (
	"context"
	"encoding/json"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/ops"
	"github.com/frannpineroo/teamup/server/internal/store"
)

type Hub struct {
	store     store.Store
	mu        sync.Mutex
	rooms     map[string]*room
	Now       func() time.Time
	OldestSeq func(ctx context.Context, workspaceID string) (int64, error)
	// OnApplied receives every committed batch Broadcast sees; it must not block.
	OnApplied func(workspaceID string, applied []domain.Op)
	// Features is advertised in every welcome frame.
	Features Features
}

// Features tells a client which optional server features are on.
type Features struct {
	Summaries       bool `json:"summaries"`
	SummarySendCode bool `json:"summarySendCode"`
}

func (h *Hub) featuresFrame() map[string]any {
	return map[string]any{"summaries": h.Features.Summaries, "summarySendCode": h.Features.SummarySendCode}
}

type room struct {
	clients  map[*Conn]struct{}
	presence map[string]domain.Presence
}

type Conn struct {
	c           *websocket.Conn
	userID      string
	clientID    string
	workspaceID string
	helloed     bool
	// revoked: access ended; the socket is closing and gets no more frames.
	revoked atomic.Bool
	writeMu sync.Mutex
	// opsBucket and presenceBucket are only touched by the Run goroutine.
	opsBucket      *bucket
	presenceBucket *bucket
}

func New(st store.Store) *Hub {
	return &Hub{store: st, rooms: map[string]*room{}}
}

func (h *Hub) now() time.Time {
	if h.Now != nil {
		return h.Now()
	}
	return time.Now().UTC()
}

func (h *Hub) oldestSeq(ctx context.Context, workspaceID string) (int64, error) {
	if h.OldestSeq != nil {
		return h.OldestSeq(ctx, workspaceID)
	}
	return h.store.OldestSeq(ctx, workspaceID)
}

func (h *Hub) Broadcast(workspaceID string, batch []domain.Op) {
	if h.OnApplied != nil && len(batch) > 0 {
		h.OnApplied(workspaceID, batch)
	}
	for _, conn := range h.conns(workspaceID) {
		vis, err := ops.VisibleOps(context.Background(), h.store, workspaceID, conn.userID, batch)
		if err != nil || len(vis) == 0 {
			continue
		}
		seq := vis[len(vis)-1].Seq
		_ = conn.send(context.Background(), map[string]any{"type": "ops", "ops": vis, "seq": seq})
	}
}

// BroadcastFrame sends frame to every connection of the workspace that finished hello.
func (h *Hub) BroadcastFrame(workspaceID string, frame map[string]any) {
	for _, conn := range h.conns(workspaceID) {
		_ = conn.send(context.Background(), frame)
	}
}

func (h *Hub) conns(workspaceID string) []*Conn {
	return h.roomConns(workspaceID, true)
}

// roomConns lists the room's connections; onlyHelloed leaves out those still handshaking.
func (h *Hub) roomConns(workspaceID string, onlyHelloed bool) []*Conn {
	h.mu.Lock()
	defer h.mu.Unlock()
	r := h.rooms[workspaceID]
	if r == nil {
		return nil
	}
	out := make([]*Conn, 0, len(r.clients))
	for c := range r.clients {
		if c.revoked.Load() {
			continue
		}
		if c.helloed || !onlyHelloed {
			out = append(out, c)
		}
	}
	return out
}

// Resync tells every connection of the workspace that something outside the oplog changed
// (a membership): clients refetch the snapshot.
func (h *Hub) Resync(workspaceID string) {
	for _, conn := range h.conns(workspaceID) {
		_ = conn.send(context.Background(), map[string]string{"type": "resync"})
	}
}

// Revoke ends access: it sends "revoked" to userID's connections (every connection when
// userID is empty) and closes them, so the client stops reconnecting.
func (h *Hub) Revoke(workspaceID, userID string) {
	for _, conn := range h.roomConns(workspaceID, false) {
		if userID != "" && conn.userID != userID {
			continue
		}
		conn.revoked.Store(true)
		_ = conn.send(context.Background(), map[string]string{"type": "revoked"})
		// Close waits for the client's close frame; never make the caller wait for it.
		go func(c *Conn) { _ = c.c.Close(websocket.StatusNormalClosure, "access revoked") }(conn)
	}
}

func (c *Conn) send(ctx context.Context, v any) error {
	c.writeMu.Lock()
	defer c.writeMu.Unlock()
	return wsjson.Write(ctx, c.c, v)
}

func (h *Hub) Run(ctx context.Context, c *websocket.Conn, workspaceID, userID string) error {
	now := h.now()
	conn := &Conn{c: c, userID: userID, workspaceID: workspaceID,
		opsBucket: newBucket(OpsPerSecond, now), presenceBucket: newBucket(PresencePerSecond, now)}
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	defer h.remove(conn)

	go h.pingLoop(ctx, conn)

	for {
		var raw map[string]any
		if err := wsjson.Read(ctx, c, &raw); err != nil {
			return err
		}
		switch typ, _ := raw["type"].(string); typ {
		case "hello":
			if err := h.onHello(ctx, conn, raw); err != nil {
				return err
			}
		case "mutate":
			if err := h.onMutate(ctx, conn, raw); err != nil {
				return err
			}
		case "ping":
			h.sweepPresence(conn.workspaceID)
			if err := conn.send(ctx, map[string]string{"type": "pong"}); err != nil {
				return err
			}
		case "presence", "typing":
			if !conn.presenceBucket.take(1, h.now()) {
				if err := conn.send(ctx, rateLimited("too many presence frames")); err != nil {
					return err
				}
				continue
			}
			if typ == "presence" {
				h.onPresence(conn, raw)
			} else {
				h.onTyping(conn, raw)
			}
		default:
			_ = conn.send(ctx, map[string]any{"type": "error", "code": "bad_request", "message": "unknown frame type"})
		}
	}
}

func (h *Hub) onHello(ctx context.Context, conn *Conn, raw map[string]any) error {
	conn.clientID, _ = raw["clientId"].(string)
	lastSeq := int64From(raw["lastSeq"])
	h.add(conn)
	conn.helloed = true
	return h.welcome(ctx, conn, lastSeq)
}

func (h *Hub) welcome(ctx context.Context, conn *Conn, lastSeq int64) error {
	head, err := h.store.HeadSeq(ctx, conn.workspaceID)
	if err != nil {
		return err
	}
	oldest, err := h.oldestSeq(ctx, conn.workspaceID)
	if err != nil {
		return err
	}
	if lastSeq < oldest {
		return conn.send(ctx, map[string]any{
			"type": "welcome", "seq": head, "presence": h.presenceList(conn.workspaceID),
			"missed": false, "resync": true, "features": h.featuresFrame(),
		})
	}
	missed := lastSeq < head
	if err := conn.send(ctx, map[string]any{
		"type": "welcome", "seq": head, "presence": h.presenceList(conn.workspaceID),
		"missed": missed, "features": h.featuresFrame(),
	}); err != nil {
		return err
	}
	if !missed {
		return nil
	}
	return h.streamGap(ctx, conn, lastSeq)
}

func (h *Hub) streamGap(ctx context.Context, conn *Conn, since int64) error {
	visible, _, err := ops.CollectVisible(ctx, h.store, conn.workspaceID, conn.userID, since, 2000)
	if err != nil {
		return err
	}
	if len(visible) == 0 {
		return nil
	}
	return conn.send(ctx, map[string]any{"type": "ops", "ops": visible, "seq": visible[len(visible)-1].Seq})
}

func (h *Hub) onMutate(ctx context.Context, conn *Conn, raw map[string]any) error {
	if !conn.helloed {
		return conn.send(ctx, map[string]any{"type": "error", "code": "bad_request", "message": "hello first"})
	}
	encoded, err := json.Marshal(raw["ops"])
	if err != nil {
		return conn.send(ctx, map[string]any{"type": "error", "code": "bad_request", "message": "ops required"})
	}
	var batch []domain.Op
	if err := json.Unmarshal(encoded, &batch); err != nil {
		return conn.send(ctx, map[string]any{"type": "error", "code": "bad_request", "message": "ops required"})
	}
	if !conn.opsBucket.take(len(batch), h.now()) {
		frame := rateLimited("too many ops")
		frame["opIds"] = opIDs(batch)
		return conn.send(ctx, frame)
	}
	applied, seq, err := ops.ApplyBatch(ctx, h.store, conn.workspaceID, conn.userID, domain.ActorUser, conn.clientID, batch)
	if err != nil {
		return conn.send(ctx, map[string]any{"type": "error", "code": "bad_request", "message": err.Error()})
	}
	if err := conn.send(ctx, map[string]any{"type": "ack", "opIds": opIDs(applied), "seq": seq}); err != nil {
		return err
	}
	h.Broadcast(conn.workspaceID, applied)
	return nil
}

func opIDs(batch []domain.Op) []string {
	ids := make([]string, len(batch))
	for i, op := range batch {
		ids[i] = op.ID
	}
	return ids
}

func rateLimited(message string) map[string]any {
	return map[string]any{"type": "error", "code": "rate_limited", "message": message}
}

func (h *Hub) onPresence(conn *Conn, raw map[string]any) {
	if !conn.helloed {
		return
	}
	now := h.now()
	p := domain.Presence{
		WorkspaceID: conn.workspaceID,
		ActorID:     conn.userID,
		ActorKind:   domain.ActorUser,
		State:       domain.PresenceState(fmtString(raw["state"])),
		Activity:    fmtString(raw["activity"]),
		UpdatedAt:   now,
		ExpiresAt:   now.Add(15 * time.Second),
	}
	if v := fmtString(raw["currentTaskId"]); v != "" {
		p.CurrentTaskID = domain.Ptr(v)
	}
	if v := fmtString(raw["filePath"]); v != "" {
		p.FilePath = domain.Ptr(v)
	}
	if n, ok := raw["progress"].(float64); ok {
		i := int(n)
		p.Progress = &i
	}
	p.Worktrees = parseWorktrees(raw["worktrees"])
	h.mu.Lock()
	if r := h.rooms[conn.workspaceID]; r != nil {
		r.presence[conn.userID] = p
	}
	h.mu.Unlock()
	h.broadcastPresence(conn.workspaceID)
}

// A client decides what its presence says, so its worktree list is bounded here.
const (
	maxPresenceWorktrees = 20
	maxWorktreeText      = 200
)

// parseWorktrees keeps the well-formed entries of a presence frame's worktrees, up to the cap.
func parseWorktrees(raw any) []domain.PresenceWorktree {
	list, _ := raw.([]any)
	var out []domain.PresenceWorktree
	for _, item := range list {
		entry, ok := item.(map[string]any)
		name, _ := entry["name"].(string)
		if !ok || name == "" {
			continue
		}
		if len(out) == maxPresenceWorktrees {
			break
		}
		branch, _ := entry["branch"].(string)
		working, _ := entry["working"].(bool)
		waiting, _ := entry["waiting"].(bool)
		w := domain.PresenceWorktree{Name: truncate(name), Branch: truncate(branch), Working: working, Waiting: waiting}
		if taskID, _ := entry["taskId"].(string); taskID != "" {
			w.TaskID = domain.Ptr(truncate(taskID))
		}
		out = append(out, w)
	}
	return out
}

func truncate(s string) string {
	if len(s) <= maxWorktreeText {
		return s
	}
	return strings.ToValidUTF8(s[:maxWorktreeText], "")
}

func (h *Hub) onTyping(conn *Conn, raw map[string]any) {
	if !conn.helloed {
		return
	}
	threadID := fmtString(raw["threadId"])
	if threadID == "" {
		return
	}
	for _, c := range h.conns(conn.workspaceID) {
		_ = c.send(context.Background(), map[string]any{
			"type": "typing", "threadId": threadID, "actorId": conn.userID,
		})
	}
}

func (h *Hub) broadcastPresence(workspaceID string) {
	h.sweepPresence(workspaceID)
	entries := h.presenceList(workspaceID)
	for _, conn := range h.conns(workspaceID) {
		_ = conn.send(context.Background(), map[string]any{"type": "presence", "entries": entries})
	}
}

func (h *Hub) sweepPresence(workspaceID string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	r := h.rooms[workspaceID]
	if r == nil {
		return
	}
	now := h.now()
	for id, p := range r.presence {
		if !p.ExpiresAt.After(now) {
			delete(r.presence, id)
		}
	}
}

func fmtString(v any) string {
	s, _ := v.(string)
	return s
}

func (h *Hub) presenceList(workspaceID string) []domain.Presence {
	h.mu.Lock()
	defer h.mu.Unlock()
	r := h.rooms[workspaceID]
	if r == nil {
		return []domain.Presence{}
	}
	now := h.now()
	out := make([]domain.Presence, 0, len(r.presence))
	for _, p := range r.presence {
		if p.ExpiresAt.After(now) {
			out = append(out, p)
		}
	}
	return out
}

func (h *Hub) add(conn *Conn) {
	h.mu.Lock()
	defer h.mu.Unlock()
	r := h.rooms[conn.workspaceID]
	if r == nil {
		r = &room{clients: map[*Conn]struct{}{}, presence: map[string]domain.Presence{}}
		h.rooms[conn.workspaceID] = r
	}
	r.clients[conn] = struct{}{}
}

func (h *Hub) remove(conn *Conn) {
	h.mu.Lock()
	defer h.mu.Unlock()
	r := h.rooms[conn.workspaceID]
	if r == nil {
		return
	}
	delete(r.clients, conn)
	if len(r.clients) == 0 {
		delete(h.rooms, conn.workspaceID)
	}
}

func (h *Hub) pingLoop(ctx context.Context, conn *Conn) {
	t := time.NewTicker(20 * time.Second)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			pctx, cancel := context.WithTimeout(ctx, 10*time.Second)
			_ = conn.c.Ping(pctx)
			cancel()
		}
	}
}

func int64From(v any) int64 {
	switch n := v.(type) {
	case float64:
		return int64(n)
	case int64:
		return n
	case json.Number:
		i, _ := n.Int64()
		return i
	default:
		return 0
	}
}
