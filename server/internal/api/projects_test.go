package api_test

import (
	"net/http"
	"testing"
	"time"

	"github.com/frannpineroo/teamup/server/internal/crypto"
	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/testfixture"
)

var hashOf = crypto.HashToken

// person creates a user that is not in any org or workspace.
func (h *harness) person(id string) string {
	h.t.Helper()
	n := time.Now().UTC()
	if err := h.store.CreateUser(ctx, &domain.User{ID: id, Email: id + "@example.com", Name: "Person " + id, Initials: "P",
		CreatedAt: n, UpdatedAt: n}); err != nil {
		h.t.Fatal(err)
	}
	return h.tokenFor(id)
}

func TestCreateWorkspaceMakesPersonalOrgAndGeneral(t *testing.T) {
	h := newHarness(t, false)
	tok := h.person("ana")
	res := h.expect(h.do("POST", "/v1/workspaces", tok, map[string]any{"name": "  Shop  ", "repoUrl": " https://github.com/a/shop "}), http.StatusCreated)
	id := str(res.body, "id")
	if str(res.body, "name") != "Shop" || str(res.body, "repoUrl") != "https://github.com/a/shop" ||
		str(res.body, "defaultBranch") != "main" || str(res.body, "role") != "owner" {
		t.Fatalf("created = %v", res.body)
	}
	orgID := str(res.body, "orgId")
	org, err := h.store.GetOrg(ctx, orgID)
	if err != nil || org.Name != "Person ana" {
		t.Fatalf("personal org = %+v, %v", org, err)
	}
	snap := h.expect(h.do("GET", "/v1/workspaces/"+id+"/snapshot", tok, nil), http.StatusOK)
	threads, _ := snap.body["threads"].([]any)
	if len(threads) != 1 {
		t.Fatalf("threads = %v", threads)
	}
	// The second project reuses the personal org.
	res2 := h.expect(h.do("POST", "/v1/workspaces", tok, map[string]any{"name": "Docs", "defaultBranch": "trunk"}), http.StatusCreated)
	if str(res2.body, "orgId") != orgID || str(res2.body, "defaultBranch") != "trunk" {
		t.Fatalf("second = %v", res2.body)
	}
}

func TestCreateWorkspaceUsesOwnedOrg(t *testing.T) {
	h := newHarness(t, false)
	res := h.expect(h.do("POST", "/v1/workspaces", h.tokenFor(testfixture.DefaultUserID), map[string]any{"name": "Extra"}), http.StatusCreated)
	if str(res.body, "orgId") != testfixture.OrgID {
		t.Fatalf("org = %s, want the seed org the user owns", str(res.body, "orgId"))
	}
}

func TestCreateWorkspaceValidation(t *testing.T) {
	h := newHarness(t, false)
	tok := h.person("ana")
	long := make([]byte, 101)
	for i := range long {
		long[i] = 'a'
	}
	for _, body := range []map[string]any{
		{"name": "   "},
		{"name": string(long)},
		{"name": "x", "defaultBranch": "has space"},
		{"name": "x", "defaultBranch": ""},
		{"name": "x", "repoUrl": string(make([]byte, 501))},
	} {
		res := h.expect(h.do("POST", "/v1/workspaces", tok, body), http.StatusBadRequest)
		if errorCode(res) != "bad_request" {
			t.Fatalf("%v: code %s", body, errorCode(res))
		}
	}
}

func TestUpdateWorkspacePermissions(t *testing.T) {
	h := newHarness(t, false)
	owner := h.tokenFor(testfixture.DefaultUserID)
	path := "/v1/workspaces/" + testfixture.WorkspaceID
	res := h.expect(h.do("PATCH", path, owner, map[string]any{"name": "Renamed", "repoUrl": ""}), http.StatusOK)
	if str(res.body, "name") != "Renamed" || res.body["repoUrl"] != nil {
		t.Fatalf("patched = %v", res.body)
	}
	member := h.person("bob")
	if err := h.store.PutWorkspaceMembership(ctx, &domain.WorkspaceMembership{WorkspaceID: testfixture.WorkspaceID, UserID: "bob",
		Role: domain.RoleMember, CreatedAt: time.Now()}); err != nil {
		t.Fatal(err)
	}
	h.expect(h.do("PATCH", path, member, map[string]any{"name": "Nope"}), http.StatusForbidden)
	h.expect(h.do("PATCH", path, h.person("eve"), map[string]any{"name": "Nope"}), http.StatusForbidden)
	h.expect(h.do("PATCH", "/v1/workspaces/missing", owner, map[string]any{"name": "Nope"}), http.StatusNotFound)
	members := h.expect(h.do("GET", path+"/members", member, nil), http.StatusOK)
	list, _ := members.body["members"].([]any)
	if len(list) != 2 {
		t.Fatalf("members = %v", members.body)
	}
}

func TestInvitationFlow(t *testing.T) {
	h := newHarness(t, false)
	owner := h.tokenFor(testfixture.DefaultUserID)
	base := "/v1/workspaces/" + testfixture.WorkspaceID + "/invitations"
	res := h.expect(h.do("POST", base, owner, map[string]any{"email": "Bob@Example.com", "role": "admin"}), http.StatusCreated)
	token := str(res.body, "token")
	if token == "" || str(res.body, "invitation", "workspaceId") != testfixture.WorkspaceID {
		t.Fatalf("invite = %v", res.body)
	}
	h.expect(h.do("POST", base, owner, map[string]any{"email": "bob@example.com"}), http.StatusConflict)

	list := h.expect(h.do("GET", base, owner, nil), http.StatusOK)
	items, _ := list.body["invitations"].([]any)
	if len(items) != 1 {
		t.Fatalf("pending = %v", list.body)
	}
	if _, leaks := items[0].(map[string]any)["tokenHash"]; leaks {
		t.Fatal("token hash leaked")
	}

	bob := h.person("bob")
	h.expect(h.do("POST", "/v1/invitations/accept", h.person("eve"), map[string]any{"token": token}), http.StatusForbidden)
	acc := h.expect(h.do("POST", "/v1/invitations/accept", bob, map[string]any{"token": token}), http.StatusOK)
	if str(acc.body, "workspace", "id") != testfixture.WorkspaceID || str(acc.body, "workspace", "role") != "admin" {
		t.Fatalf("accept = %v", acc.body)
	}
	h.expect(h.do("GET", "/v1/workspaces/"+testfixture.WorkspaceID+"/snapshot", bob, nil), http.StatusOK)
	om, err := h.store.GetOrgMembership(ctx, testfixture.OrgID, "bob")
	if err != nil || om.Role != domain.RoleMember {
		t.Fatalf("org membership = %+v, %v", om, err)
	}
	// Accepting again is idempotent for the same person.
	h.expect(h.do("POST", "/v1/invitations/accept", bob, map[string]any{"token": token}), http.StatusOK)
	// Bob is in the project now: inviting him again conflicts.
	h.expect(h.do("POST", base, owner, map[string]any{"email": "bob@example.com"}), http.StatusConflict)
}

func TestInvitationAcceptedByOtherConflicts(t *testing.T) {
	h := newHarness(t, false)
	owner := h.tokenFor(testfixture.DefaultUserID)
	base := "/v1/workspaces/" + testfixture.WorkspaceID + "/invitations"
	token := str(h.expect(h.do("POST", base, owner, map[string]any{"email": "bob@example.com"}), http.StatusCreated).body, "token")
	h.expect(h.do("POST", "/v1/invitations/accept", h.person("bob"), map[string]any{"token": token}), http.StatusOK)
	inv, err := h.store.GetInvitationByTokenHash(ctx, hashOf(token))
	if err != nil {
		t.Fatal(err)
	}
	other := "someone-else"
	inv.AcceptedBy = &other
	if err := h.store.UpdateInvitation(ctx, inv); err != nil {
		t.Fatal(err)
	}
	h.expect(h.do("POST", "/v1/invitations/accept", h.tokenFor("bob"), map[string]any{"token": token}), http.StatusConflict)
}

func TestInviteOrgMemberToAnotherProjectAndKeepHigherRole(t *testing.T) {
	h := newHarness(t, false)
	owner := h.tokenFor(testfixture.DefaultUserID)
	second := h.expect(h.do("POST", "/v1/workspaces", owner, map[string]any{"name": "Second"}), http.StatusCreated)
	secondID := str(second.body, "id")
	// bob is an org admin and a project admin of the seed project.
	h.person("bob")
	n := time.Now()
	if err := h.store.PutOrgMembership(ctx, &domain.OrgMembership{OrgID: testfixture.OrgID, UserID: "bob", Role: domain.RoleAdmin, CreatedAt: n}); err != nil {
		t.Fatal(err)
	}
	if err := h.store.PutWorkspaceMembership(ctx, &domain.WorkspaceMembership{WorkspaceID: testfixture.WorkspaceID, UserID: "bob", Role: domain.RoleAdmin, CreatedAt: n}); err != nil {
		t.Fatal(err)
	}
	// Being in the org does not block an invitation to a project bob is not in.
	token := str(h.expect(h.do("POST", "/v1/workspaces/"+secondID+"/invitations", owner, map[string]any{"email": "bob@example.com", "role": "guest"}), http.StatusCreated).body, "token")
	h.expect(h.do("POST", "/v1/invitations/accept", h.tokenFor("bob"), map[string]any{"token": token}), http.StatusOK)
	om, _ := h.store.GetOrgMembership(ctx, testfixture.OrgID, "bob")
	if om.Role != domain.RoleAdmin {
		t.Fatalf("org role downgraded to %s", om.Role)
	}
	wm, _ := h.store.GetWorkspaceMembership(ctx, secondID, "bob")
	if wm.Role != domain.RoleGuest {
		t.Fatalf("project role = %s, want guest", wm.Role)
	}
}

func TestInvitationPermissionsRevokeAndExpiry(t *testing.T) {
	h := newHarness(t, false)
	owner := h.tokenFor(testfixture.DefaultUserID)
	base := "/v1/workspaces/" + testfixture.WorkspaceID + "/invitations"
	h.person("adm")
	if err := h.store.PutWorkspaceMembership(ctx, &domain.WorkspaceMembership{WorkspaceID: testfixture.WorkspaceID, UserID: "adm",
		Role: domain.RoleAdmin, CreatedAt: time.Now()}); err != nil {
		t.Fatal(err)
	}
	mem := h.person("mem")
	if err := h.store.PutWorkspaceMembership(ctx, &domain.WorkspaceMembership{WorkspaceID: testfixture.WorkspaceID, UserID: "mem",
		Role: domain.RoleMember, CreatedAt: time.Now()}); err != nil {
		t.Fatal(err)
	}
	h.expect(h.do("POST", base, mem, map[string]any{"email": "x@example.com"}), http.StatusForbidden)
	h.expect(h.do("GET", base, mem, nil), http.StatusForbidden)
	h.expect(h.do("POST", base, h.tokenFor("adm"), map[string]any{"email": "x@example.com", "role": "owner"}), http.StatusForbidden)
	h.expect(h.do("POST", base, owner, map[string]any{"email": "x@example.com", "role": "boss"}), http.StatusBadRequest)
	h.expect(h.do("POST", base, owner, map[string]any{"email": "not-an-email"}), http.StatusBadRequest)

	created := h.expect(h.do("POST", base, owner, map[string]any{"email": "x@example.com"}), http.StatusCreated)
	invID := str(created.body, "invitation", "id")
	token := str(created.body, "token")
	h.expect(h.do("DELETE", base+"/"+invID, mem, nil), http.StatusForbidden)
	h.expect(h.do("DELETE", base+"/"+invID, owner, nil), http.StatusNoContent)
	h.expect(h.do("DELETE", base+"/"+invID, owner, nil), http.StatusNotFound)
	h.expect(h.do("POST", "/v1/invitations/accept", h.person("x"), map[string]any{"token": token}), http.StatusNotFound)

	// Expired: listed with expired=true, cannot be accepted, and reinviting reissues it.
	again := h.expect(h.do("POST", base, owner, map[string]any{"email": "x@example.com"}), http.StatusCreated)
	h.now = h.now.Add(8 * 24 * time.Hour)
	list := h.expect(h.do("GET", base, owner, nil), http.StatusOK)
	items, _ := list.body["invitations"].([]any)
	if len(items) != 1 || items[0].(map[string]any)["expired"] != true {
		t.Fatalf("expired listing = %v", list.body)
	}
	h.expect(h.do("POST", "/v1/invitations/accept", h.tokenFor("x"), map[string]any{"token": str(again.body, "token")}), http.StatusNotFound)
	reissued := h.expect(h.do("POST", base, owner, map[string]any{"email": "x@example.com"}), http.StatusCreated)
	if str(reissued.body, "invitation", "id") != str(again.body, "invitation", "id") {
		t.Fatal("an expired invitation was not reissued")
	}
	h.expect(h.do("POST", "/v1/orgs/"+testfixture.OrgID+"/invitations", owner, map[string]any{"email": "y@example.com"}), http.StatusNotFound)
}

func TestUpdateWorkspaceNullRepoURLClearsIt(t *testing.T) {
	h := newHarness(t, false)
	owner := h.tokenFor(testfixture.DefaultUserID)
	path := "/v1/workspaces/" + testfixture.WorkspaceID
	h.expect(h.do("PATCH", path, owner, map[string]any{"repoUrl": "https://github.com/a/b"}), http.StatusOK)
	res := h.expect(h.do("PATCH", path, owner, `{"repoUrl": null}`), http.StatusOK)
	if res.body["repoUrl"] != nil {
		t.Fatalf("repoUrl after null = %v", res.body["repoUrl"])
	}
	// An absent field still leaves the value alone.
	h.expect(h.do("PATCH", path, owner, map[string]any{"repoUrl": "https://github.com/a/b"}), http.StatusOK)
	res = h.expect(h.do("PATCH", path, owner, map[string]any{"name": "Kept"}), http.StatusOK)
	if str(res.body, "repoUrl") != "https://github.com/a/b" {
		t.Fatalf("repoUrl after absent = %v", res.body["repoUrl"])
	}
}
