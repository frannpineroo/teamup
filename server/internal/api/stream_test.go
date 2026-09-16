package api_test

import (
	"context"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"

	"github.com/frannpineroo/teamup/server/internal/seed"
)

func dialStream(t *testing.T, h *harness, token string) *websocket.Conn {
	t.Helper()
	wsURL := "ws" + strings.TrimPrefix(h.server.URL, "http") + "/v1/workspaces/" + seed.WorkspaceID + "/stream?accessToken=" + url.QueryEscape(token)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	t.Cleanup(cancel)
	c, _, err := websocket.Dial(ctx, wsURL, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = c.CloseNow() })
	return c
}

func readJSON(t *testing.T, c *websocket.Conn) map[string]any {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	var frame map[string]any
	if err := wsjson.Read(ctx, c, &frame); err != nil {
		t.Fatal(err)
	}
	return frame
}

func TestStreamEchoesHTTPMutation(t *testing.T) {
	h := newHarness(t, false)
	tok := h.tokenFor(seed.DefaultUserID)
	snap := h.expect(h.do("GET", "/v1/workspaces/"+seed.WorkspaceID+"/snapshot", tok, nil), 200)
	seq, _ := snap.body["seq"].(float64)

	c := dialStream(t, h, tok)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := wsjson.Write(ctx, c, map[string]any{"type": "hello", "clientId": "web", "lastSeq": seq}); err != nil {
		t.Fatal(err)
	}
	welcome := readJSON(t, c)
	if welcome["type"] != "welcome" {
		t.Fatalf("welcome = %v", welcome)
	}

	h.expect(h.do("POST", "/v1/workspaces/"+seed.WorkspaceID+"/mutations", tok, map[string]any{
		"clientId": "web",
		"ops": []any{map[string]any{
			"id": "op-ws-echo", "op": "task.create", "entityId": "task-ws-echo",
			"payload": map[string]any{"title": "From HTTP"},
		}},
	}), 200)

	frame := readJSON(t, c)
	if frame["type"] != "ops" {
		t.Fatalf("frame = %v", frame)
	}
	if !containsOpID(map[string]any{"ops": frame["ops"]}, "op-ws-echo") {
		t.Fatalf("missing echo: %v", frame)
	}
}

func TestStreamPing(t *testing.T) {
	h := newHarness(t, false)
	tok := h.tokenFor(seed.DefaultUserID)
	c := dialStream(t, h, tok)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := wsjson.Write(ctx, c, map[string]any{"type": "hello", "clientId": "web", "lastSeq": 0}); err != nil {
		t.Fatal(err)
	}
	if got := readJSON(t, c); got["type"] != "welcome" {
		t.Fatalf("welcome = %v", got)
	}
	if err := wsjson.Write(ctx, c, map[string]any{"type": "ping"}); err != nil {
		t.Fatal(err)
	}
	if got := readJSON(t, c); got["type"] != "pong" {
		t.Fatalf("pong = %v", got)
	}
}

func TestStreamLivesPast35s(t *testing.T) {
	h := newHarness(t, false)
	tok := h.tokenFor(seed.DefaultUserID)
	c := dialStream(t, h, tok)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	if err := wsjson.Write(ctx, c, map[string]any{"type": "hello", "clientId": "web", "lastSeq": 0}); err != nil {
		t.Fatal(err)
	}
	cancel()
	if got := readJSON(t, c); got["type"] != "welcome" {
		t.Fatalf("welcome = %v", got)
	}
	time.Sleep(36 * time.Second)
	ctx, cancel = context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := wsjson.Write(ctx, c, map[string]any{"type": "ping"}); err != nil {
		t.Fatal(err)
	}
	if got := readJSON(t, c); got["type"] != "pong" {
		t.Fatalf("after 35s pong = %v", got)
	}
}

func TestStreamCatchUp(t *testing.T) {
	h := newHarness(t, false)
	tok := h.tokenFor(seed.DefaultUserID)
	h.expect(h.do("POST", "/v1/workspaces/"+seed.WorkspaceID+"/mutations", tok, map[string]any{
		"clientId": "web",
		"ops": []any{map[string]any{
			"id": "op-catchup", "op": "task.create", "entityId": "task-catchup",
			"payload": map[string]any{"title": "Catch up"},
		}},
	}), 200)

	c := dialStream(t, h, tok)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := wsjson.Write(ctx, c, map[string]any{"type": "hello", "clientId": "web", "lastSeq": 0}); err != nil {
		t.Fatal(err)
	}
	welcome := readJSON(t, c)
	if welcome["type"] != "welcome" || welcome["missed"] != true {
		t.Fatalf("welcome = %v", welcome)
	}
	frame := readJSON(t, c)
	if frame["type"] != "ops" || !containsOpID(map[string]any{"ops": frame["ops"]}, "op-catchup") {
		t.Fatalf("gap = %v", frame)
	}
}

func TestStreamResync(t *testing.T) {
	h := newHarness(t, false)
	h.hub.OldestSeq = func(context.Context, string) (int64, error) { return 50, nil }
	tok := h.tokenFor(seed.DefaultUserID)
	c := dialStream(t, h, tok)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := wsjson.Write(ctx, c, map[string]any{"type": "hello", "clientId": "web", "lastSeq": 10}); err != nil {
		t.Fatal(err)
	}
	welcome := readJSON(t, c)
	if welcome["type"] != "welcome" || welcome["resync"] != true {
		t.Fatalf("welcome = %v", welcome)
	}
	ctx, cancel = context.WithTimeout(context.Background(), 200*time.Millisecond)
	defer cancel()
	var extra map[string]any
	if err := wsjson.Read(ctx, c, &extra); err == nil {
		t.Fatalf("unexpected gap frame %v", extra)
	}
}
