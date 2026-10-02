package api_test

import (
	"context"
	"net/http"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/testfixture"
)

func (h *harness) member(id string, role domain.OrgRole) string {
	h.t.Helper()
	tok := h.person(id)
	n := time.Now()
	if err := h.store.PutOrgMembership(ctx, &domain.OrgMembership{OrgID: testfixture.OrgID, UserID: id, Role: domain.RoleMember, CreatedAt: n}); err != nil {
		h.t.Fatal(err)
	}
	if err := h.store.PutWorkspaceMembership(ctx, &domain.WorkspaceMembership{WorkspaceID: testfixture.WorkspaceID, UserID: id, Role: role, CreatedAt: n}); err != nil {
		h.t.Fatal(err)
	}
	return tok
}

const membersPath = "/v1/workspaces/" + testfixture.WorkspaceID + "/members/"

func TestUpdateMemberRules(t *testing.T) {
	h := newHarness(t, false)
	owner := h.tokenFor(testfixture.DefaultUserID)
	adm := h.member("adm", domain.RoleAdmin)
	mem := h.member("mem", domain.RoleMember)

	h.expect(h.do("PATCH", membersPath+"adm", mem, map[string]any{"role": "member"}), http.StatusForbidden)
	h.expect(h.do("PATCH", membersPath+testfixture.DefaultUserID, adm, map[string]any{"role": "member"}), http.StatusForbidden)
	h.expect(h.do("PATCH", membersPath+"mem", adm, map[string]any{"role": "owner"}), http.StatusForbidden)
	h.expect(h.do("PATCH", membersPath+"mem", adm, map[string]any{"role": "boss"}), http.StatusBadRequest)
	h.expect(h.do("PATCH", membersPath+"ghost", adm, map[string]any{"role": "admin"}), http.StatusNotFound)
	res := h.expect(h.do("PATCH", membersPath+"mem", adm, map[string]any{"role": "admin"}), http.StatusOK)
	if str(res.body, "role") != "admin" || str(res.body, "user", "id") != "mem" {
		t.Fatalf("patched = %v", res.body)
	}
	res = h.expect(h.do("PATCH", membersPath+testfixture.DefaultUserID, owner, map[string]any{"role": "admin"}), http.StatusConflict)
	if errorCode(res) != "conflict" {
		t.Fatalf("last owner: %v", res.body)
	}
	h.expect(h.do("PATCH", membersPath+"adm", owner, map[string]any{"role": "owner"}), http.StatusOK)
	h.expect(h.do("PATCH", membersPath+testfixture.DefaultUserID, owner, map[string]any{"role": "admin"}), http.StatusOK)
}

func TestRemoveAndLeaveMember(t *testing.T) {
	h := newHarness(t, false)
	owner := h.tokenFor(testfixture.DefaultUserID)
	adm := h.member("adm", domain.RoleAdmin)
	mem := h.member("mem", domain.RoleMember)
	h.member("other", domain.RoleMember)

	h.expect(h.do("DELETE", membersPath+"other", mem, nil), http.StatusForbidden)
	h.expect(h.do("DELETE", membersPath+testfixture.DefaultUserID, adm, nil), http.StatusForbidden)
	h.expect(h.do("DELETE", membersPath+testfixture.DefaultUserID, owner, nil), http.StatusConflict)
	h.expect(h.do("DELETE", membersPath+"ghost", adm, nil), http.StatusNotFound)
	h.expect(h.do("DELETE", membersPath+"other", adm, nil), http.StatusNoContent)
	h.expect(h.do("DELETE", membersPath+"mem", mem, nil), http.StatusNoContent) // leaving
	h.expect(h.do("GET", "/v1/workspaces/"+testfixture.WorkspaceID+"/snapshot", mem, nil), http.StatusForbidden)
	if _, err := h.store.GetOrgMembership(ctx, testfixture.OrgID, "mem"); err == nil {
		t.Fatal("org membership kept with no project left")
	}
}

func TestDeleteWorkspace(t *testing.T) {
	h := newHarness(t, false)
	owner := h.tokenFor(testfixture.DefaultUserID)
	adm := h.member("adm", domain.RoleAdmin)
	path := "/v1/workspaces/" + testfixture.WorkspaceID
	h.expect(h.do("DELETE", path, adm, nil), http.StatusForbidden)
	h.expect(h.do("DELETE", path, owner, nil), http.StatusNoContent)
	h.expect(h.do("GET", path+"/snapshot", owner, nil), http.StatusNotFound)
	h.expect(h.do("DELETE", path, owner, nil), http.StatusNotFound)
}

func TestOrgListsNeedOrgAdmin(t *testing.T) {
	h := newHarness(t, false)
	mem := h.member("mem", domain.RoleMember)
	h.expect(h.do("GET", "/v1/orgs/"+testfixture.OrgID+"/members", mem, nil), http.StatusForbidden)
	h.expect(h.do("GET", "/v1/orgs/"+testfixture.OrgID+"/agents", mem, nil), http.StatusForbidden)
	h.expect(h.do("GET", "/v1/orgs/"+testfixture.OrgID+"/members", h.tokenFor(testfixture.DefaultUserID), nil), http.StatusOK)
}

// connectLive connects token to the fixture workspace's stream and waits for welcome.
func connectLive(t *testing.T, h *harness, token string) *websocket.Conn {
	t.Helper()
	c := dialStream(t, h, token)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := wsjson.Write(ctx, c, map[string]any{"type": "hello", "clientId": "web", "lastSeq": 0}); err != nil {
		t.Fatal(err)
	}
	for {
		if f := readJSON(t, c); f["type"] == "welcome" {
			return c
		}
	}
}

// waitFrame reads frames until one has the given type.
func waitFrame(t *testing.T, c *websocket.Conn, typ string) {
	t.Helper()
	for {
		if f := readJSON(t, c); f["type"] == typ {
			return
		}
	}
}

func TestRevokeAndResyncFrames(t *testing.T) {
	h := newHarness(t, false)
	ownerTok := h.tokenFor(testfixture.DefaultUserID)
	memTok := h.member("mem", domain.RoleMember)
	ownerConn := connectLive(t, h, ownerTok)
	memConn := connectLive(t, h, memTok)

	start := time.Now()
	h.expect(h.do("DELETE", membersPath+"mem", ownerTok, nil), http.StatusNoContent)
	// Closing sockets must not hold the response: a slow client cannot delay it.
	if took := time.Since(start); took > 2*time.Second {
		t.Fatalf("DELETE took %s", took)
	}
	waitFrame(t, memConn, "revoked")
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	var frame map[string]any
	if err := wsjson.Read(ctx, memConn, &frame); err == nil {
		t.Fatalf("connection still open after revoke: %v", frame)
	}
	waitFrame(t, ownerConn, "resync")
}
