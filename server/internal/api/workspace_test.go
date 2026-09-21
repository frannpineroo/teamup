package api_test

import (
	"strconv"
	"testing"

	"github.com/frannpineroo/teamup/server/internal/seed"
)

func TestSnapshotRequiresAuth(t *testing.T) {
	h := newHarness(t, false)
	res := h.do("GET", "/v1/workspaces/"+seed.WorkspaceID+"/snapshot", "", nil)
	if res.status != 401 || errorCode(res) != "unauthorized" {
		t.Fatalf("got %d %v", res.status, res.body)
	}
}

func TestSnapshotForbiddenIfNotMember(t *testing.T) {
	h := newHarness(t, false)
	tok := h.tokenFor("stranger")
	res := h.do("GET", "/v1/workspaces/"+seed.WorkspaceID+"/snapshot", tok, nil)
	if res.status != 403 || errorCode(res) != "forbidden" {
		t.Fatalf("got %d %v", res.status, res.body)
	}
}

func TestSnapshotNotFound(t *testing.T) {
	h := newHarness(t, false)
	tok := h.tokenFor(seed.DefaultUserID)
	res := h.do("GET", "/v1/workspaces/no-such/snapshot", tok, nil)
	if res.status != 404 || errorCode(res) != "not_found" {
		t.Fatalf("got %d %v", res.status, res.body)
	}
}

func TestSnapshotOK(t *testing.T) {
	h := newHarness(t, false)
	tok := h.tokenFor(seed.DefaultUserID)
	res := h.expect(h.do("GET", "/v1/workspaces/"+seed.WorkspaceID+"/snapshot", tok, nil), 200)
	ws, _ := res.body["workspace"].(map[string]any)
	if ws["id"] != seed.WorkspaceID {
		t.Fatalf("workspace = %v", res.body["workspace"])
	}
	if _, ok := res.body["seq"]; !ok {
		t.Fatal("missing seq")
	}
}

func TestMutationsRequiresAuth(t *testing.T) {
	h := newHarness(t, false)
	res := h.do("POST", "/v1/workspaces/"+seed.WorkspaceID+"/mutations", "", map[string]any{
		"clientId": "web",
		"ops":      []any{},
	})
	if res.status != 401 || errorCode(res) != "unauthorized" {
		t.Fatalf("got %d %v", res.status, res.body)
	}
}

func TestMutationsCreateAndIdempotent(t *testing.T) {
	h := newHarness(t, false)
	tok := h.tokenFor(seed.DefaultUserID)
	body := map[string]any{
		"clientId": "web",
		"ops": []any{map[string]any{
			"id": "op-http-task", "op": "task.create", "entityId": "task-http",
			"payload": map[string]any{"title": "Via HTTP"},
		}},
	}
	res := h.expect(h.do("POST", "/v1/workspaces/"+seed.WorkspaceID+"/mutations", tok, body), 200)
	applied, _ := res.body["applied"].([]any)
	if len(applied) != 1 {
		t.Fatalf("applied = %v", res.body["applied"])
	}
	first, _ := applied[0].(map[string]any)
	if first["seq"] == nil {
		t.Fatal("missing seq on applied op")
	}
	again := h.expect(h.do("POST", "/v1/workspaces/"+seed.WorkspaceID+"/mutations", tok, body), 200)
	second, _ := again.body["applied"].([]any)[0].(map[string]any)
	if second["seq"] != first["seq"] {
		t.Fatalf("seq %v vs %v", second["seq"], first["seq"])
	}
	snap := h.expect(h.do("GET", "/v1/workspaces/"+seed.WorkspaceID+"/snapshot", tok, nil), 200)
	n := 0
	for _, raw := range snap.body["tasks"].([]any) {
		if raw.(map[string]any)["id"] == "task-http" {
			n++
		}
	}
	if n != 1 {
		t.Fatalf("task count %d", n)
	}
}

func TestListOpsAndVisibility(t *testing.T) {
	h := newHarness(t, false)
	tok := h.tokenFor(seed.DefaultUserID)
	h.expect(h.do("POST", "/v1/workspaces/"+seed.WorkspaceID+"/mutations", tok, map[string]any{
		"clientId": "web",
		"ops": []any{
			map[string]any{"id": "op-vis-task", "op": "task.create", "entityId": "task-vis",
				"payload": map[string]any{"title": "Public task"}},
			map[string]any{"id": "op-vis-th", "op": "thread.create", "entityId": "thread-vis-priv",
				"payload": map[string]any{"kind": "chat", "visibility": "private", "title": "P"}},
			map[string]any{"id": "op-vis-msg", "op": "message.create", "entityId": "msg-vis-priv",
				"payload": map[string]any{"threadId": "thread-vis-priv", "body": "secret"}},
		},
	}), 200)

	mine := h.expect(h.do("GET", "/v1/workspaces/"+seed.WorkspaceID+"/ops?since=0", tok, nil), 200)
	if !containsOpID(mine.body, "op-vis-task") || !containsOpID(mine.body, "op-vis-msg") {
		t.Fatalf("owner ops = %v", mine.body["ops"])
	}

	other := h.expect(h.do("GET", "/v1/workspaces/"+seed.WorkspaceID+"/ops?since=0", h.tokenFor("martin"), nil), 200)
	if !containsOpID(other.body, "op-vis-task") {
		t.Fatal("member missing public task op")
	}
	if containsOpID(other.body, "op-vis-th") || containsOpID(other.body, "op-vis-msg") {
		t.Fatalf("leaked private ops: %v", other.body["ops"])
	}
}

func containsOpID(body map[string]any, id string) bool {
	raw, _ := body["ops"].([]any)
	for _, item := range raw {
		m, _ := item.(map[string]any)
		if m["id"] == id {
			return true
		}
	}
	return false
}

func TestRateLimitMutationsHTTP(t *testing.T) {
	h := newHarness(t, false)
	tok := h.tokenFor(seed.DefaultUserID)
	path := "/v1/workspaces/" + seed.WorkspaceID + "/mutations"
	for i := 0; i < 100; i++ {
		id := "op-http-rl-" + strconv.Itoa(i)
		h.expect(h.do("POST", path, tok, map[string]any{"clientId": "web", "ops": []any{
			map[string]any{"id": id, "op": "task.create", "entityId": "task-" + id,
				"payload": map[string]any{"title": id}},
		}}), 200)
	}
	res := h.expect(h.do("POST", path, tok, map[string]any{"clientId": "web", "ops": []any{
		map[string]any{"id": "op-http-rl-over", "op": "task.create", "entityId": "task-http-rl-over",
			"payload": map[string]any{"title": "over"}},
	}}), 429)
	if errorCode(res) != "rate_limited" {
		t.Fatalf("body = %v", res.body)
	}
}
