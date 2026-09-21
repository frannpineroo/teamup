package api_test

import (
	"context"
	"net/http"
	"net/url"
	"strconv"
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

func hello(t *testing.T, c *websocket.Conn, lastSeq int64) map[string]any {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := wsjson.Write(ctx, c, map[string]any{"type": "hello", "clientId": "web", "lastSeq": lastSeq}); err != nil {
		t.Fatal(err)
	}
	got := readJSON(t, c)
	if got["type"] != "welcome" {
		t.Fatalf("welcome = %v", got)
	}
	return got
}

func TestPresenceFanoutAndTTL(t *testing.T) {
	h := newHarness(t, false)
	now := time.Now().UTC()
	h.hub.Now = func() time.Time { return now }

	aTok := h.tokenFor(seed.DefaultUserID)
	bTok := h.tokenFor("martin")
	a := dialStream(t, h, aTok)
	b := dialStream(t, h, bTok)
	hello(t, a, 0)
	hello(t, b, 0)

	before := h.expect(h.do("GET", "/v1/workspaces/"+seed.WorkspaceID+"/ops?since=0", aTok, nil), 200)
	beforeSeq := before.body["seq"]

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := wsjson.Write(ctx, a, map[string]any{"type": "presence", "state": "working", "activity": "editing"}); err != nil {
		t.Fatal(err)
	}
	_ = readJSON(t, a) // sender also receives the fan-out
	frame := readJSON(t, b)
	if frame["type"] != "presence" {
		t.Fatalf("presence = %v", frame)
	}
	entries, _ := frame["entries"].([]any)
	found := false
	for _, raw := range entries {
		m, _ := raw.(map[string]any)
		if m["actorId"] == seed.DefaultUserID {
			found = true
		}
	}
	if !found {
		t.Fatalf("missing actor in %v", frame)
	}

	after := h.expect(h.do("GET", "/v1/workspaces/"+seed.WorkspaceID+"/ops?since=0", aTok, nil), 200)
	if after.body["seq"] != beforeSeq {
		t.Fatalf("presence wrote oplog seq %v -> %v", beforeSeq, after.body["seq"])
	}

	now = now.Add(16 * time.Second)
	if err := wsjson.Write(ctx, b, map[string]any{"type": "ping"}); err != nil {
		t.Fatal(err)
	}
	_ = readJSON(t, b) // pong
	if err := wsjson.Write(ctx, b, map[string]any{"type": "presence", "state": "active", "activity": "idle"}); err != nil {
		t.Fatal(err)
	}
	expired := readJSON(t, a)
	if expired["type"] != "presence" {
		t.Fatalf("expire frame = %v", expired)
	}
	for _, raw := range expired["entries"].([]any) {
		m, _ := raw.(map[string]any)
		if m["actorId"] == seed.DefaultUserID {
			t.Fatal("expired presence still present")
		}
	}
}

func TestTypingFanout(t *testing.T) {
	h := newHarness(t, false)
	a := dialStream(t, h, h.tokenFor(seed.DefaultUserID))
	b := dialStream(t, h, h.tokenFor("martin"))
	hello(t, a, 0)
	hello(t, b, 0)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := wsjson.Write(ctx, a, map[string]any{"type": "typing", "threadId": "thread-x"}); err != nil {
		t.Fatal(err)
	}
	_ = readJSON(t, a)
	frame := readJSON(t, b)
	if frame["type"] != "typing" || frame["threadId"] != "thread-x" || frame["actorId"] != seed.DefaultUserID {
		t.Fatalf("typing = %v", frame)
	}
}

func mutateFrame(id string) map[string]any {
	return map[string]any{"type": "mutate", "ops": []any{map[string]any{
		"id": id, "op": "task.create", "entityId": "task-" + id,
		"payload": map[string]any{"title": id},
	}}}
}

func TestRateLimitStreamOps(t *testing.T) {
	h := newHarness(t, false)
	now := time.Now().UTC()
	h.hub.Now = func() time.Time { return now }
	tok := h.tokenFor(seed.DefaultUserID)
	before := h.expect(h.do("GET", "/v1/workspaces/"+seed.WorkspaceID+"/ops?since=0", tok, nil), 200)
	beforeSeq, _ := before.body["seq"].(float64)

	c := dialStream(t, h, tok)
	hello(t, c, int64(beforeSeq))
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	const sent = 101
	for i := 0; i < sent; i++ {
		if err := wsjson.Write(ctx, c, mutateFrame("op-rl-"+strconv.Itoa(i))); err != nil {
			t.Fatal(err)
		}
	}
	acks, limited := 0, 0
	for acks+limited < sent {
		frame := readJSON(t, c)
		switch frame["type"] {
		case "ack":
			acks++
		case "error":
			if frame["code"] != "rate_limited" {
				t.Fatalf("error = %v", frame)
			}
			if ids, _ := frame["opIds"].([]any); len(ids) != 1 {
				t.Fatalf("rate_limited without opIds: %v", frame)
			}
			limited++
		}
	}
	if limited == 0 {
		t.Fatalf("no rate_limited error after %d mutate frames", sent)
	}

	after := h.expect(h.do("GET", "/v1/workspaces/"+seed.WorkspaceID+"/ops?since=0", tok, nil), 200)
	afterSeq, _ := after.body["seq"].(float64)
	if afterSeq-beforeSeq > 100 {
		t.Fatalf("head seq grew by %v, want <= 100", afterSeq-beforeSeq)
	}
}

func TestRateLimitStreamPresence(t *testing.T) {
	h := newHarness(t, false)
	now := time.Now().UTC()
	h.hub.Now = func() time.Time { return now }
	c := dialStream(t, h, h.tokenFor(seed.DefaultUserID))
	hello(t, c, 0)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	const sent = 21
	for i := 0; i < sent; i++ {
		if err := wsjson.Write(ctx, c, map[string]any{"type": "presence", "state": "active", "activity": "idle"}); err != nil {
			t.Fatal(err)
		}
	}
	fanouts, limited := 0, 0
	for fanouts+limited < sent {
		frame := readJSON(t, c)
		switch frame["type"] {
		case "presence":
			fanouts++
		case "error":
			if frame["code"] != "rate_limited" {
				t.Fatalf("error = %v", frame)
			}
			limited++
		}
	}
	if fanouts != 20 || limited != 1 {
		t.Fatalf("fanouts=%d limited=%d, want 20 and 1", fanouts, limited)
	}
}

func TestStreamVisibility(t *testing.T) {
	h := newHarness(t, false)
	owner := dialStream(t, h, h.tokenFor(seed.DefaultUserID))
	other := dialStream(t, h, h.tokenFor("martin"))
	hello(t, owner, 0)
	hello(t, other, 0)

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := wsjson.Write(ctx, owner, map[string]any{"type": "mutate", "ops": []any{
		map[string]any{"id": "op-leak-th", "op": "thread.create", "entityId": "thread-leak",
			"payload": map[string]any{"kind": "chat", "visibility": "private", "title": "P"}},
		map[string]any{"id": "op-leak-msg", "op": "message.create", "entityId": "msg-leak",
			"payload": map[string]any{"threadId": "thread-leak", "body": "secret"}},
	}}); err != nil {
		t.Fatal(err)
	}
	if got := readJSON(t, owner); got["type"] != "ack" {
		t.Fatalf("ack = %v", got)
	}
	mine := readJSON(t, owner)
	if mine["type"] != "ops" || !containsOpID(mine, "op-leak-msg") {
		t.Fatalf("owner missing private op: %v", mine)
	}

	if err := wsjson.Write(ctx, owner, mutateFrame("op-leak-public")); err != nil {
		t.Fatal(err)
	}
	theirs := readJSON(t, other)
	if theirs["type"] != "ops" || !containsOpID(theirs, "op-leak-public") {
		t.Fatalf("member frame = %v", theirs)
	}
	if containsOpID(theirs, "op-leak-th") || containsOpID(theirs, "op-leak-msg") {
		t.Fatalf("leaked private ops: %v", theirs)
	}
}

func dialWithOrigin(t *testing.T, h *harness, origin string) (*websocket.Conn, *http.Response, error) {
	t.Helper()
	wsURL := "ws" + strings.TrimPrefix(h.server.URL, "http") + "/v1/workspaces/" + seed.WorkspaceID +
		"/stream?accessToken=" + url.QueryEscape(h.tokenFor(seed.DefaultUserID))
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	c, resp, err := websocket.Dial(ctx, wsURL, &websocket.DialOptions{HTTPHeader: http.Header{"Origin": {origin}}})
	if c != nil {
		t.Cleanup(func() { _ = c.CloseNow() })
	}
	return c, resp, err
}

func TestStreamRejectsForeignOrigin(t *testing.T) {
	h := newHarness(t, false)
	_, resp, err := dialWithOrigin(t, h, "https://evil.example")
	if err == nil {
		t.Fatal("foreign origin was accepted")
	}
	if resp == nil || resp.StatusCode != http.StatusForbidden {
		t.Fatalf("resp = %v, want 403", resp)
	}
}

func TestStreamAcceptsConfiguredOrigin(t *testing.T) {
	h := newHarness(t, false)
	c, _, err := dialWithOrigin(t, h, "http://localhost:3000")
	if err != nil {
		t.Fatal(err)
	}
	hello(t, c, 0)
}
