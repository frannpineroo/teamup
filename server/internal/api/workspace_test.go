package api_test

import (
	"strconv"
	"sync"
	"testing"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/testfixture"
)

func TestSnapshotRequiresAuth(t *testing.T) {
	h := newHarness(t, false)
	res := h.do("GET", "/v1/workspaces/"+testfixture.WorkspaceID+"/snapshot", "", nil)
	if res.status != 401 || errorCode(res) != "unauthorized" {
		t.Fatalf("got %d %v", res.status, res.body)
	}
}

func TestSnapshotForbiddenIfNotMember(t *testing.T) {
	h := newHarness(t, false)
	tok := h.tokenFor("stranger")
	res := h.do("GET", "/v1/workspaces/"+testfixture.WorkspaceID+"/snapshot", tok, nil)
	if res.status != 403 || errorCode(res) != "forbidden" {
		t.Fatalf("got %d %v", res.status, res.body)
	}
}

func TestSnapshotNotFound(t *testing.T) {
	h := newHarness(t, false)
	tok := h.tokenFor(testfixture.DefaultUserID)
	res := h.do("GET", "/v1/workspaces/no-such/snapshot", tok, nil)
	if res.status != 404 || errorCode(res) != "not_found" {
		t.Fatalf("got %d %v", res.status, res.body)
	}
}

func TestSnapshotOK(t *testing.T) {
	h := newHarness(t, false)
	tok := h.tokenFor(testfixture.DefaultUserID)
	res := h.expect(h.do("GET", "/v1/workspaces/"+testfixture.WorkspaceID+"/snapshot", tok, nil), 200)
	ws, _ := res.body["workspace"].(map[string]any)
	if ws["id"] != testfixture.WorkspaceID {
		t.Fatalf("workspace = %v", res.body["workspace"])
	}
	if _, ok := res.body["seq"]; !ok {
		t.Fatal("missing seq")
	}
}

func TestMutationsRequiresAuth(t *testing.T) {
	h := newHarness(t, false)
	res := h.do("POST", "/v1/workspaces/"+testfixture.WorkspaceID+"/mutations", "", map[string]any{
		"clientId": "web",
		"ops":      []any{},
	})
	if res.status != 401 || errorCode(res) != "unauthorized" {
		t.Fatalf("got %d %v", res.status, res.body)
	}
}

func TestMutationsCreateAndIdempotent(t *testing.T) {
	h := newHarness(t, false)
	tok := h.tokenFor(testfixture.DefaultUserID)
	body := map[string]any{
		"clientId": "web",
		"ops": []any{map[string]any{
			"id": "op-http-task", "op": "task.create", "entityId": "task-http",
			"payload": map[string]any{"title": "Via HTTP"},
		}},
	}
	res := h.expect(h.do("POST", "/v1/workspaces/"+testfixture.WorkspaceID+"/mutations", tok, body), 200)
	applied, _ := res.body["applied"].([]any)
	if len(applied) != 1 {
		t.Fatalf("applied = %v", res.body["applied"])
	}
	first, _ := applied[0].(map[string]any)
	if first["seq"] == nil {
		t.Fatal("missing seq on applied op")
	}
	again := h.expect(h.do("POST", "/v1/workspaces/"+testfixture.WorkspaceID+"/mutations", tok, body), 200)
	second, _ := again.body["applied"].([]any)[0].(map[string]any)
	if second["seq"] != first["seq"] {
		t.Fatalf("seq %v vs %v", second["seq"], first["seq"])
	}
	snap := h.expect(h.do("GET", "/v1/workspaces/"+testfixture.WorkspaceID+"/snapshot", tok, nil), 200)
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
	tok := h.tokenFor(testfixture.DefaultUserID)
	path := "/v1/workspaces/" + testfixture.WorkspaceID + "/mutations"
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

func TestMutationsCallOnApplied(t *testing.T) {
	h := newHarness(t, false)
	var mu sync.Mutex
	var got []domain.Op
	h.hub.OnApplied = func(workspaceID string, applied []domain.Op) {
		mu.Lock()
		defer mu.Unlock()
		if workspaceID == testfixture.WorkspaceID {
			got = append(got, applied...)
		}
	}
	tok := h.tokenFor(testfixture.DefaultUserID)
	h.expect(h.do("POST", "/v1/workspaces/"+testfixture.WorkspaceID+"/mutations", tok, map[string]any{
		"clientId": "web",
		"ops": []any{map[string]any{
			"id": "op-applied", "op": "task.create", "entityId": "task-applied",
			"payload": map[string]any{"title": "Applied"},
		}},
	}), 200)
	mu.Lock()
	defer mu.Unlock()
	if len(got) != 1 || got[0].ID != "op-applied" || got[0].Seq == 0 {
		t.Fatalf("OnApplied ops = %+v", got)
	}
}
