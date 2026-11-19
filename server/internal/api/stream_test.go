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

	"github.com/frannpineroo/teamup/server/internal/testfixture"
)

func dialStream(t *testing.T, h *harness, token string) *websocket.Conn {
	t.Helper()
	wsURL := "ws" + strings.TrimPrefix(h.server.URL, "http") + "/v1/workspaces/" + testfixture.WorkspaceID + "/stream?accessToken=" + url.QueryEscape(token)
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
	tok := h.tokenFor(testfixture.DefaultUserID)
	snap := h.expect(h.do("GET", "/v1/workspaces/"+testfixture.WorkspaceID+"/snapshot", tok, nil), 200)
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

	h.expect(h.do("POST", "/v1/workspaces/"+testfixture.WorkspaceID+"/mutations", tok, map[string]any{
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
	tok := h.tokenFor(testfixture.DefaultUserID)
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
	tok := h.tokenFor(testfixture.DefaultUserID)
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
	tok := h.tokenFor(testfixture.DefaultUserID)
	h.expect(h.do("POST", "/v1/workspaces/"+testfixture.WorkspaceID+"/mutations", tok, map[string]any{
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
	tok := h.tokenFor(testfixture.DefaultUserID)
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
	tok := h.tokenFor(testfixture.DefaultUserID)
	before := h.expect(h.do("GET", "/v1/workspaces/"+testfixture.WorkspaceID+"/ops?since=0", tok, nil), 200)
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

	after := h.expect(h.do("GET", "/v1/workspaces/"+testfixture.WorkspaceID+"/ops?since=0", tok, nil), 200)
	afterSeq, _ := after.body["seq"].(float64)
	if afterSeq-beforeSeq > 100 {
		t.Fatalf("head seq grew by %v, want <= 100", afterSeq-beforeSeq)
	}
}

func TestRateLimitStreamPresence(t *testing.T) {
	h := newHarness(t, false)
	now := time.Now().UTC()
	h.hub.Now = func() time.Time { return now }
	c := dialStream(t, h, h.tokenFor(testfixture.DefaultUserID))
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

func dialWithOrigin(t *testing.T, h *harness, origin string) (*websocket.Conn, *http.Response, error) {
	t.Helper()
	wsURL := "ws" + strings.TrimPrefix(h.server.URL, "http") + "/v1/workspaces/" + testfixture.WorkspaceID +
		"/stream?accessToken=" + url.QueryEscape(h.tokenFor(testfixture.DefaultUserID))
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

// presenceEntry publishes a presence frame and returns this user's entry from the fan-out.
func presenceEntry(t *testing.T, frame map[string]any) map[string]any {
	t.Helper()
	h := newHarness(t, false)
	c := dialStream(t, h, h.tokenFor(testfixture.DefaultUserID))
	hello(t, c, 0)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	frame["type"], frame["state"], frame["activity"] = "presence", "active", "idle"
	if err := wsjson.Write(ctx, c, frame); err != nil {
		t.Fatal(err)
	}
	for {
		got := readJSON(t, c)
		if got["type"] != "presence" {
			continue
		}
		return got["entries"].([]any)[0].(map[string]any)
	}
}

func TestPresenceCarriesWorktrees(t *testing.T) {
	entry := presenceEntry(t, map[string]any{"worktrees": []any{
		map[string]any{"name": "login", "branch": "task-42-login", "taskId": "task-42", "working": true},
		map[string]any{"name": "scratch", "branch": "", "working": false},
	}})
	list := entry["worktrees"].([]any)
	first, second := list[0].(map[string]any), list[1].(map[string]any)
	if len(list) != 2 || first["name"] != "login" || first["branch"] != "task-42-login" || first["taskId"] != "task-42" || first["working"] != true {
		t.Fatalf("worktrees = %v", list)
	}
	if _, has := second["taskId"]; has || second["working"] != false {
		t.Fatalf("loose = %v", second)
	}
}

func TestPresenceCarriesWaiting(t *testing.T) {
	entry := presenceEntry(t, map[string]any{"worktrees": []any{
		map[string]any{"name": "a", "working": true, "waiting": true},
		map[string]any{"name": "b", "working": true},
	}})
	list := entry["worktrees"].([]any)
	a, b := list[0].(map[string]any), list[1].(map[string]any)
	if a["waiting"] != true || b["waiting"] != false {
		t.Fatalf("waiting = %v, %v", a, b)
	}
}

func TestPresenceWithoutWorktreesStillWorks(t *testing.T) {
	entry := presenceEntry(t, map[string]any{})
	if _, has := entry["worktrees"]; has || entry["state"] != "active" {
		t.Fatalf("entry = %v", entry)
	}
}

func TestPresenceDropsJunkWorktrees(t *testing.T) {
	if entry := presenceEntry(t, map[string]any{"worktrees": "nope"}); entry["worktrees"] != nil {
		t.Fatalf("not a list: %v", entry)
	}
	entry := presenceEntry(t, map[string]any{"worktrees": []any{"x", 3, map[string]any{"branch": "no-name"}, map[string]any{"name": "ok", "branch": 7, "taskId": 9, "working": "yes"}}})
	list := entry["worktrees"].([]any)
	only := list[0].(map[string]any)
	if len(list) != 1 || only["name"] != "ok" || only["branch"] != "" || only["working"] != false {
		t.Fatalf("worktrees = %v", list)
	}
	if _, has := only["taskId"]; has {
		t.Fatalf("taskId = %v", only)
	}
}

func TestPresenceCapsWorktrees(t *testing.T) {
	var many []any
	for range 25 {
		many = append(many, map[string]any{"name": strings.Repeat("n", 300), "branch": strings.Repeat("b", 300)})
	}
	list := presenceEntry(t, map[string]any{"worktrees": many})["worktrees"].([]any)
	if len(list) != 20 {
		t.Fatalf("%d entries", len(list))
	}
	first := list[0].(map[string]any)
	if len(first["name"].(string)) != 200 || len(first["branch"].(string)) != 200 {
		t.Fatalf("name %d, branch %d", len(first["name"].(string)), len(first["branch"].(string)))
	}
}

func TestStreamBroadcastFrame(t *testing.T) {
	h := newHarness(t, false)
	c := dialStream(t, h, h.tokenFor(testfixture.DefaultUserID))
	hello(t, c, 0)
	h.hub.BroadcastFrame(testfixture.WorkspaceID, map[string]any{"type": "test.frame", "n": 1})
	got := readJSON(t, c)
	for got["type"] == "presence" {
		got = readJSON(t, c)
	}
	if got["type"] != "test.frame" || got["n"] != float64(1) {
		t.Fatalf("frame = %v", got)
	}
}
