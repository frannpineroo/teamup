package ws

import (
	"context"
	"encoding/json"
	"sync"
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
	writeMu     sync.Mutex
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
	for _, conn := range h.conns(workspaceID) {
		vis, err := ops.VisibleOps(context.Background(), h.store, workspaceID, conn.userID, batch)
		if err != nil || len(vis) == 0 {
			continue
		}
		seq := vis[len(vis)-1].Seq
		_ = conn.send(context.Background(), map[string]any{"type": "ops", "ops": vis, "seq": seq})
	}
}

func (h *Hub) conns(workspaceID string) []*Conn {
	h.mu.Lock()
	defer h.mu.Unlock()
	r := h.rooms[workspaceID]
	if r == nil {
		return nil
	}
	out := make([]*Conn, 0, len(r.clients))
	for c := range r.clients {
		if c.helloed {
			out = append(out, c)
		}
	}
	return out
}

func (c *Conn) send(ctx context.Context, v any) error {
	c.writeMu.Lock()
	defer c.writeMu.Unlock()
	return wsjson.Write(ctx, c.c, v)
}

func (h *Hub) Run(ctx context.Context, c *websocket.Conn, workspaceID, userID string) error {
	conn := &Conn{c: c, userID: userID, workspaceID: workspaceID}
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
			if err := conn.send(ctx, map[string]string{"type": "pong"}); err != nil {
				return err
			}
		case "presence":
			h.onPresence(conn, raw)
		case "typing":
			h.onTyping(conn, raw)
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
			"missed": false, "resync": true,
		})
	}
	missed := lastSeq < head
	if err := conn.send(ctx, map[string]any{
		"type": "welcome", "seq": head, "presence": h.presenceList(conn.workspaceID),
		"missed": missed,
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
	applied, seq, err := ops.ApplyBatch(ctx, h.store, conn.workspaceID, conn.userID, domain.ActorUser, conn.clientID, batch)
	if err != nil {
		return conn.send(ctx, map[string]any{"type": "error", "code": "bad_request", "message": err.Error()})
	}
	ids := make([]string, len(applied))
	for i, op := range applied {
		ids[i] = op.ID
	}
	if err := conn.send(ctx, map[string]any{"type": "ack", "opIds": ids, "seq": seq}); err != nil {
		return err
	}
	h.Broadcast(conn.workspaceID, applied)
	return nil
}

func (h *Hub) onPresence(conn *Conn, raw map[string]any) {
	// Filled in the presence corte; unknown frames must not crash the socket.
	_ = conn
	_ = raw
}

func (h *Hub) onTyping(conn *Conn, raw map[string]any) {
	_ = conn
	_ = raw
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
