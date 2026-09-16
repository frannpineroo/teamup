package api_test

import (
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
