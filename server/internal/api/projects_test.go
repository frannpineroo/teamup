package api_test

import (
	"errors"
	"net/http"
	"strings"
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

// invite creates an invitation to the seed project as the fixture owner.
func (h *harness) invite(email string) result {
	h.t.Helper()
	return h.expect(h.do("POST", "/v1/workspaces/"+testfixture.WorkspaceID+"/invitations", h.tokenFor(testfixture.DefaultUserID),
		map[string]any{"email": email}), http.StatusCreated)
}

func TestInvitationEmailSent(t *testing.T) {
	h := newHarness(t, false)
	res := h.invite("bob@example.com")
	if res.body["emailSent"] != true {
		t.Fatalf("emailSent = %v", res.body["emailSent"])
	}
	ws, err := h.store.GetWorkspace(ctx, testfixture.WorkspaceID)
	if err != nil {
		t.Fatal(err)
	}
	msgs := h.mail.messages()
	if len(msgs) != 1 || msgs[0].To != "bob@example.com" ||
		msgs[0].Subject != testfixture.DefaultUserID+" invited you to "+ws.Name+" on teamup" {
		t.Fatalf("messages = %+v", msgs)
	}
	if token := str(res.body, "token"); strings.Contains(msgs[0].Text, token) {
		t.Fatal("the invitation email carries the token")
	}
	if !strings.Contains(msgs[0].Text, "Open teamup and sign in with bob@example.com to accept.") {
		t.Fatalf("text = %q", msgs[0].Text)
	}

	// Reissuing an expired one mails again.
	h.now = h.now.Add(7*24*time.Hour + time.Minute)
	if res := h.invite("bob@example.com"); res.body["emailSent"] != true {
		t.Fatalf("reissue emailSent = %v", res.body["emailSent"])
	}
	if n := len(h.mail.messages()); n != 2 {
		t.Fatalf("messages after reissue = %d, want 2", n)
	}
}

func TestInvitationEmailFailureKeepsInvitation(t *testing.T) {
	h := newHarness(t, false)
	h.mail.fail = errors.New("smtp down")
	res := h.invite("bob@example.com")
	if res.body["emailSent"] != false || str(res.body, "token") == "" {
		t.Fatalf("invite = %v", res.body)
	}
	list := h.expect(h.do("GET", "/v1/workspaces/"+testfixture.WorkspaceID+"/invitations", h.tokenFor(testfixture.DefaultUserID), nil), http.StatusOK)
	if items, _ := list.body["invitations"].([]any); len(items) != 1 {
		t.Fatalf("admin list = %v", list.body)
	}
}

func mine(h *harness, token string) []any {
	h.t.Helper()
	res := h.expect(h.do("GET", "/v1/invitations/mine", token, nil), http.StatusOK)
	items, ok := res.body["invitations"].([]any)
	if !ok {
		h.t.Fatalf("mine = %v", res.body)
	}
	return items
}

func TestMyInvitations(t *testing.T) {
	h := newHarness(t, false)
	owner := h.tokenFor(testfixture.DefaultUserID)
	second := str(h.expect(h.do("POST", "/v1/workspaces", owner, map[string]any{"name": "Second"}), http.StatusCreated).body, "id")
	bob := h.person("bob")
	h.invite("bob@example.com")
	h.now = h.now.Add(time.Second)
	h.expect(h.do("POST", "/v1/workspaces/"+second+"/invitations", owner, map[string]any{"email": "bob@example.com"}), http.StatusCreated)
	h.invite("other@example.com")

	items := mine(h, bob)
	if len(items) != 2 {
		t.Fatalf("bob's invitations = %v", items)
	}
	first := items[0].(map[string]any)
	if str(first, "workspace", "id") != second || str(first, "workspace", "name") != "Second" ||
		str(first, "invitedBy", "name") != testfixture.DefaultUserID || str(first, "role") != "member" {
		t.Fatalf("newest = %v", first)
	}
	if got := mine(h, h.person("eve")); len(got) != 0 {
		t.Fatalf("eve's invitations = %v", got)
	}

	// Declined, revoked and expired ones are left out.
	h.expect(h.do("POST", "/v1/invitations/"+str(first, "id")+"/decline", bob, nil), http.StatusNoContent)
	other := mine(h, bob)[0].(map[string]any)
	h.expect(h.do("DELETE", "/v1/workspaces/"+testfixture.WorkspaceID+"/invitations/"+str(other, "id"), owner, nil), http.StatusNoContent)
	if got := mine(h, bob); len(got) != 0 {
		t.Fatalf("after decline and revoke = %v", got)
	}
	carol := h.person("carol")
	h.invite("carol@example.com")
	h.now = h.now.Add(8 * 24 * time.Hour)
	if got := mine(h, carol); len(got) != 0 {
		t.Fatalf("expired = %v", got)
	}
}

func TestAcceptInvitationByID(t *testing.T) {
	h := newHarness(t, false)
	owner := h.tokenFor(testfixture.DefaultUserID)
	bob := h.person("bob")
	id := str(h.invite("bob@example.com").body, "invitation", "id")

	h.expect(h.do("POST", "/v1/invitations/"+id+"/accept", h.person("eve"), nil), http.StatusForbidden)
	acc := h.expect(h.do("POST", "/v1/invitations/"+id+"/accept", bob, nil), http.StatusOK)
	if str(acc.body, "workspace", "id") != testfixture.WorkspaceID || str(acc.body, "workspace", "role") != "member" {
		t.Fatalf("accept = %v", acc.body)
	}
	if _, err := h.store.GetWorkspaceMembership(ctx, testfixture.WorkspaceID, "bob"); err != nil {
		t.Fatalf("bob is not a member: %v", err)
	}
	wantCode(t, h.do("POST", "/v1/invitations/missing/accept", bob, nil), http.StatusNotFound, "not_found")

	carol := h.person("carol")
	revoked := str(h.invite("carol@example.com").body, "invitation", "id")
	h.expect(h.do("DELETE", "/v1/workspaces/"+testfixture.WorkspaceID+"/invitations/"+revoked, owner, nil), http.StatusNoContent)
	wantCode(t, h.do("POST", "/v1/invitations/"+revoked+"/accept", carol, nil), http.StatusNotFound, "not_found")

	declined := str(h.invite("carol@example.com").body, "invitation", "id")
	h.expect(h.do("POST", "/v1/invitations/"+declined+"/decline", carol, nil), http.StatusNoContent)
	wantCode(t, h.do("POST", "/v1/invitations/"+declined+"/accept", carol, nil), http.StatusNotFound, "not_found")

	expired := str(h.invite("carol@example.com").body, "invitation", "id")
	h.now = h.now.Add(8 * 24 * time.Hour)
	wantCode(t, h.do("POST", "/v1/invitations/"+expired+"/accept", carol, nil), http.StatusNotFound, "not_found")
}

func TestDeclineInvitation(t *testing.T) {
	h := newHarness(t, false)
	owner := h.tokenFor(testfixture.DefaultUserID)
	base := "/v1/workspaces/" + testfixture.WorkspaceID + "/invitations"
	bob := h.person("bob")
	res := h.invite("bob@example.com")
	id, token := str(res.body, "invitation", "id"), str(res.body, "token")

	h.expect(h.do("POST", "/v1/invitations/"+id+"/decline", h.person("eve"), nil), http.StatusForbidden)
	h.expect(h.do("POST", "/v1/invitations/"+id+"/decline", bob, nil), http.StatusNoContent)
	wantCode(t, h.do("POST", "/v1/invitations/"+id+"/decline", bob, nil), http.StatusNotFound, "not_found")

	list := h.expect(h.do("GET", base, owner, nil), http.StatusOK)
	items, _ := list.body["invitations"].([]any)
	if len(items) != 1 || items[0].(map[string]any)["declined"] != true || str(items[0].(map[string]any), "declinedAt") == "" {
		t.Fatalf("admin list = %v", list.body)
	}
	wantCode(t, h.do("DELETE", base+"/"+id, owner, nil), http.StatusNotFound, "not_found")
	wantCode(t, h.do("POST", "/v1/invitations/accept", bob, map[string]any{"token": token}), http.StatusNotFound, "not_found")
}

func TestDeclineFreesConflict(t *testing.T) {
	h := newHarness(t, false)
	owner := h.tokenFor(testfixture.DefaultUserID)
	bob := h.person("bob")
	first := str(h.invite("bob@example.com").body, "invitation", "id")
	h.expect(h.do("POST", "/v1/invitations/"+first+"/decline", bob, nil), http.StatusNoContent)

	h.now = h.now.Add(time.Second)
	again := str(h.invite("bob@example.com").body, "invitation", "id")
	items := mine(h, bob)
	if len(items) != 1 || str(items[0].(map[string]any), "id") != again {
		t.Fatalf("bob's invitations after re-invite = %v", items)
	}
	list := h.expect(h.do("GET", "/v1/workspaces/"+testfixture.WorkspaceID+"/invitations", owner, nil), http.StatusOK)
	if all, _ := list.body["invitations"].([]any); len(all) != 2 {
		t.Fatalf("admin must see both rows: %v", list.body)
	}
}
