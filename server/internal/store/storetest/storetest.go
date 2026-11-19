// Package storetest is the behavioural contract for store.Store. memstore and pgstore both
// run it, which is what keeps the two implementations from drifting apart.
package storetest

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
	"testing"
	"time"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/seed"
	"github.com/frannpineroo/teamup/server/internal/store"
)

// Opener returns a fresh, empty store for one subtest.
type Opener func(t *testing.T) store.Store

func Run(t *testing.T, open Opener) {
	t.Run("users", func(t *testing.T) { testUsers(t, open(t)) })
	t.Run("identities", func(t *testing.T) { testIdentities(t, open(t)) })
	t.Run("login sessions", func(t *testing.T) { testLoginSessions(t, open(t)) })
	t.Run("email login codes", func(t *testing.T) { testEmailLoginCodes(t, open(t)) })
	t.Run("device sessions", func(t *testing.T) { testDeviceSessions(t, open(t)) })
	t.Run("orgs and members", func(t *testing.T) { testOrgs(t, open(t)) })
	t.Run("invitations", func(t *testing.T) { testInvitations(t, open(t)) })
	t.Run("invitations for email", func(t *testing.T) { testInvitationsForEmail(t, open(t)) })
	t.Run("projects", func(t *testing.T) { testProjects(t, open(t)) })
	t.Run("membership and deletion", func(t *testing.T) { testMembershipAndDeletion(t, open(t)) })
	t.Run("agents integrations workspaces", func(t *testing.T) { testAgentsWorkspaces(t, open(t)) })
	t.Run("apply", func(t *testing.T) { testApply(t, open(t)) })
	t.Run("tasks by branch", func(t *testing.T) { testTasksByBranch(t, open(t)) })
	t.Run("labels", func(t *testing.T) { testLabels(t, open(t)) })
	t.Run("snapshot visibility", func(t *testing.T) { testSnapshotVisibility(t, open(t)) })
	t.Run("seed", func(t *testing.T) { testSeed(t, open(t)) })
	t.Run("pull requests", func(t *testing.T) { testPullRequests(t, open(t)) })
	t.Run("summary upsert and get", func(t *testing.T) { testSummaryUpsertAndGet(t, open(t)) })
	t.Run("mark stale keeps dirty_at", func(t *testing.T) { testMarkStaleCreatesAndKeepsDirtyAt(t, open(t)) })
	t.Run("list stale across workspaces", func(t *testing.T) { testListStaleAcrossWorkspaces(t, open(t)) })
	t.Run("replace open attention", func(t *testing.T) { testReplaceOpenAttention(t, open(t)) })
	t.Run("agent run nullable agent", func(t *testing.T) { testAgentRunNullableAgentAndNewFields(t, open(t)) })
	t.Run("summary facts", func(t *testing.T) { testSummaryFacts(t, open(t)) })
	t.Run("summaries survive apply", func(t *testing.T) { testSummariesSurviveApply(t, open(t)) })
}

var ctx = context.Background()

func now() time.Time { return time.Now().UTC().Truncate(time.Microsecond) }

func must(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func wantErr(t *testing.T, err, target error) {
	t.Helper()
	if !errors.Is(err, target) {
		t.Fatalf("want %v, got %v", target, err)
	}
}

func mkUser(t *testing.T, s store.Store, id string) {
	t.Helper()
	n := now()
	must(t, s.CreateUser(ctx, &domain.User{ID: id, Email: id + "@example.com", Name: id, Initials: "X", CreatedAt: n, UpdatedAt: n}))
}

func mkOrg(t *testing.T, s store.Store, id string, license domain.LicenseKind) {
	t.Helper()
	n := now()
	must(t, s.CreateOrg(ctx, &domain.Organization{ID: id, Name: id, Slug: id, LicenseKind: license, CreatedAt: n, UpdatedAt: n}))
}

func mkWorkspace(t *testing.T, s store.Store, id, orgID string) {
	t.Helper()
	n := now()
	must(t, s.CreateWorkspace(ctx, &domain.Workspace{ID: id, OrgID: orgID, Name: id, DefaultBranch: "main", CreatedAt: n, UpdatedAt: n}))
}

func testUsers(t *testing.T, s store.Store) {
	n := now()
	must(t, s.CreateUser(ctx, &domain.User{ID: "u1", Email: "ana@example.com", Name: "Ana", Initials: "A", CreatedAt: n, UpdatedAt: n}))

	got, err := s.GetUserByEmail(ctx, "ANA@example.com")
	must(t, err)
	if got.ID != "u1" || !got.CreatedAt.Equal(n) {
		t.Fatalf("GetUserByEmail = %+v", got)
	}
	wantErr(t, s.CreateUser(ctx, &domain.User{ID: "u2", Email: "ana@example.com", Name: "Dup", Initials: "D", CreatedAt: n, UpdatedAt: n}), store.ErrConflict)
	_, err = s.GetUser(ctx, "missing")
	wantErr(t, err, store.ErrNotFound)

	got.Name = "Ana B"
	got.AvatarURL = domain.Ptr("https://example.com/a.png")
	must(t, s.UpdateUser(ctx, got))
	again, err := s.GetUser(ctx, "u1")
	must(t, err)
	if again.Name != "Ana B" || domain.Deref(again.AvatarURL) == "" {
		t.Fatalf("UpdateUser not persisted: %+v", again)
	}
	wantErr(t, s.UpdateUser(ctx, &domain.User{ID: "missing", Email: "m@example.com"}), store.ErrNotFound)
}

func testIdentities(t *testing.T, s store.Store) {
	mkUser(t, s, "u1")
	n := now()
	first := &domain.Identity{ID: "i1", UserID: "u1", Provider: domain.ProviderGitHub, ProviderUserID: "42",
		AccessTokenEnc: []byte{1, 2, 3}, CreatedAt: n, UpdatedAt: n}
	must(t, s.UpsertIdentity(ctx, first))

	second := &domain.Identity{ID: "i-other", UserID: "u1", Provider: domain.ProviderGitHub, ProviderUserID: "42",
		ProviderLogin: domain.Ptr("ana"), CreatedAt: n.Add(time.Hour), UpdatedAt: n.Add(time.Hour)}
	must(t, s.UpsertIdentity(ctx, second))
	if second.ID != "i1" {
		t.Fatalf("upsert must keep the existing id, got %q", second.ID)
	}
	got, err := s.GetIdentity(ctx, domain.ProviderGitHub, "42")
	must(t, err)
	if got.ID != "i1" || domain.Deref(got.ProviderLogin) != "ana" || !got.CreatedAt.Equal(n) {
		t.Fatalf("GetIdentity = %+v", got)
	}
	_, err = s.GetIdentity(ctx, domain.ProviderGoogle, "42")
	wantErr(t, err, store.ErrNotFound)

	// An email identity: provider_user_id is the email, no provider tokens.
	must(t, s.UpsertIdentity(ctx, &domain.Identity{ID: "i-email", UserID: "u1", Provider: domain.ProviderEmail,
		ProviderUserID: "u1@example.com", CreatedAt: n, UpdatedAt: n}))
	byEmail, err := s.GetIdentity(ctx, domain.ProviderEmail, "u1@example.com")
	must(t, err)
	if byEmail.UserID != "u1" || byEmail.AccessTokenEnc != nil || byEmail.RefreshTokenEnc != nil {
		t.Fatalf("email identity = %+v", byEmail)
	}
}

func testEmailLoginCodes(t *testing.T, s store.Store) {
	n := now()
	mk := func(id, email, ip string, created time.Time) *domain.EmailLoginCode {
		return &domain.EmailLoginCode{ID: id, Email: email, CodeHash: "hash-" + id, IP: ip,
			ExpiresAt: created.Add(5 * time.Minute), CreatedAt: created}
	}
	must(t, s.CreateEmailLoginCode(ctx, mk("c-old", "a@example.com", "10.0.0.1", n.Add(-2*time.Minute))))
	must(t, s.CreateEmailLoginCode(ctx, mk("c-new", "a@example.com", "10.0.0.1", n)))
	must(t, s.CreateEmailLoginCode(ctx, mk("c-other", "b@example.com", "10.0.0.2", n)))
	wantErr(t, s.CreateEmailLoginCode(ctx, mk("c-new", "a@example.com", "10.0.0.1", n)), store.ErrConflict)

	count := func(email string, since time.Time) int {
		t.Helper()
		c, err := s.CountEmailLoginCodes(ctx, email, since)
		must(t, err)
		return c
	}
	if got := count("a@example.com", n.Add(-time.Minute)); got != 1 {
		t.Fatalf("count last minute = %d, want 1", got)
	}
	if got := count("A@example.com", n.Add(-time.Hour)); got != 2 {
		t.Fatalf("count last hour = %d, want 2", got)
	}
	byIP, err := s.CountEmailLoginCodesByIP(ctx, "10.0.0.1", n.Add(-time.Hour))
	must(t, err)
	otherIP, err := s.CountEmailLoginCodesByIP(ctx, "10.0.0.2", n.Add(-time.Hour))
	must(t, err)
	if byIP != 2 || otherIP != 1 {
		t.Fatalf("count by ip = %d/%d, want 2/1", byIP, otherIP)
	}

	latest, err := s.LatestEmailLoginCode(ctx, "a@example.com", n)
	must(t, err)
	if latest.ID != "c-new" || latest.CodeHash != "hash-c-new" || latest.IP != "10.0.0.1" {
		t.Fatalf("latest = %+v", latest)
	}

	for range domain.EmailCodeMaxAttempts {
		must(t, s.AddEmailLoginAttempt(ctx, "c-new"))
	}
	wantErr(t, s.AddEmailLoginAttempt(ctx, "c-new"), store.ErrConflict)
	wantErr(t, s.ConsumeEmailLoginCode(ctx, "c-new", n), store.ErrConflict)
	latest, err = s.LatestEmailLoginCode(ctx, "a@example.com", n)
	must(t, err)
	if latest.ID != "c-old" {
		t.Fatalf("latest after three attempts = %q, want c-old", latest.ID)
	}

	must(t, s.ConsumeEmailLoginCode(ctx, "c-old", n))
	wantErr(t, s.ConsumeEmailLoginCode(ctx, "c-old", n), store.ErrConflict)
	_, err = s.LatestEmailLoginCode(ctx, "a@example.com", n)
	wantErr(t, err, store.ErrNotFound)

	// An expired code is never the latest.
	must(t, s.CreateEmailLoginCode(ctx, mk("c-expired", "a@example.com", "10.0.0.1", n.Add(-10*time.Minute))))
	_, err = s.LatestEmailLoginCode(ctx, "a@example.com", n)
	wantErr(t, err, store.ErrNotFound)

	must(t, s.ConsumeEmailLoginCodes(ctx, "b@example.com", n))
	_, err = s.LatestEmailLoginCode(ctx, "b@example.com", n)
	wantErr(t, err, store.ErrNotFound)

	must(t, s.CreateEmailLoginCode(ctx, mk("c-stale", "a@example.com", "10.0.0.1", n.Add(-25*time.Hour))))
	before := count("a@example.com", time.Time{})
	must(t, s.DeleteEmailLoginCodesBefore(ctx, n.Add(-time.Hour)))
	if after := count("a@example.com", time.Time{}); after != before-1 {
		t.Fatalf("delete before: count %d -> %d, want one fewer", before, after)
	}
}

func testLoginSessions(t *testing.T, s store.Store) {
	mkUser(t, s, "u1")
	n := now()
	ls := &domain.LoginSession{ID: "ls1", Provider: domain.ProviderGitHub, RedirectURI: "http://127.0.0.1:1/callback",
		ClientState: "state", CodeChallenge: "challenge", ExpiresAt: n.Add(10 * time.Minute), CreatedAt: n}
	must(t, s.CreateLoginSession(ctx, ls))
	wantErr(t, s.CreateLoginSession(ctx, ls), store.ErrConflict)

	got, err := s.GetLoginSession(ctx, "ls1")
	must(t, err)
	got.AuthCodeHash = domain.Ptr("hash")
	got.UserID = domain.Ptr("u1")
	must(t, s.UpdateLoginSession(ctx, got))

	must(t, s.ConsumeLoginSession(ctx, "ls1", n))
	wantErr(t, s.ConsumeLoginSession(ctx, "ls1", n), store.ErrConflict)
	wantErr(t, s.ConsumeLoginSession(ctx, "missing", n), store.ErrNotFound)

	got, err = s.GetLoginSession(ctx, "ls1")
	must(t, err)
	if got.ConsumedAt == nil || domain.Deref(got.AuthCodeHash) != "hash" || domain.Deref(got.UserID) != "u1" {
		t.Fatalf("login session after consume = %+v", got)
	}
}

func testDeviceSessions(t *testing.T, s store.Store) {
	mkUser(t, s, "u1")
	n := now()
	mk := func(id, hash, device string) *domain.DeviceSession {
		return &domain.DeviceSession{ID: id, UserID: "u1", DeviceID: device, RefreshTokenHash: hash,
			LastSeenAt: n, ExpiresAt: n.Add(24 * time.Hour), CreatedAt: n}
	}
	must(t, s.CreateDeviceSession(ctx, mk("d1", "h1", "dev-a")))
	must(t, s.CreateDeviceSession(ctx, mk("d2", "h2", "dev-b")))
	wantErr(t, s.CreateDeviceSession(ctx, mk("d3", "h1", "dev-a")), store.ErrConflict)

	must(t, s.RotateDeviceSession(ctx, "d1", n, mk("d1b", "h1b", "dev-a")))
	old, err := s.GetDeviceSessionByRefreshHash(ctx, "h1")
	must(t, err)
	if old.RevokedAt == nil {
		t.Fatal("rotation must revoke the old session")
	}
	next, err := s.GetDeviceSessionByRefreshHash(ctx, "h1b")
	must(t, err)
	if next.RevokedAt != nil {
		t.Fatal("rotation must create an active session")
	}

	wantErr(t, s.RotateDeviceSession(ctx, "d1", n, mk("d1c", "h1c", "dev-a")), store.ErrConflict)
	_, err = s.GetDeviceSessionByRefreshHash(ctx, "h1c")
	wantErr(t, err, store.ErrNotFound)
	wantErr(t, s.RotateDeviceSession(ctx, "missing", n, mk("d9", "h9", "dev-a")), store.ErrNotFound)

	must(t, s.RevokeDeviceChain(ctx, "u1", "dev-a"))
	chain, err := s.GetDeviceSession(ctx, "d1b")
	must(t, err)
	other, err := s.GetDeviceSession(ctx, "d2")
	must(t, err)
	if chain.RevokedAt == nil || other.RevokedAt != nil {
		t.Fatalf("chain revocation must hit only dev-a: d1b=%v d2=%v", chain.RevokedAt, other.RevokedAt)
	}
}

func testOrgs(t *testing.T, s store.Store) {
	mkUser(t, s, "u1")
	mkUser(t, s, "u2")
	mkOrg(t, s, "o1", domain.LicenseStandard)
	n := now()
	wantErr(t, s.CreateOrg(ctx, &domain.Organization{ID: "o2", Name: "Other", Slug: "o1", LicenseKind: domain.LicenseStandard, CreatedAt: n, UpdatedAt: n}), store.ErrConflict)
	bySlug, err := s.GetOrgBySlug(ctx, "o1")
	must(t, err)
	if bySlug.ID != "o1" {
		t.Fatalf("GetOrgBySlug = %+v", bySlug)
	}

	must(t, s.PutOrgMembership(ctx, &domain.OrgMembership{OrgID: "o1", UserID: "u1", Role: domain.RoleOwner, CreatedAt: n}))
	must(t, s.PutOrgMembership(ctx, &domain.OrgMembership{OrgID: "o1", UserID: "u2", Role: domain.RoleMember, CreatedAt: n}))
	must(t, s.PutOrgMembership(ctx, &domain.OrgMembership{OrgID: "o1", UserID: "u2", Role: domain.RoleAdmin, CreatedAt: n}))
	m, err := s.GetOrgMembership(ctx, "o1", "u2")
	must(t, err)
	if m.Role != domain.RoleAdmin {
		t.Fatalf("membership upsert: role = %s", m.Role)
	}
	wantErr(t, s.PutOrgMembership(ctx, &domain.OrgMembership{OrgID: "o1", UserID: "ghost", Role: domain.RoleMember, CreatedAt: n}), store.ErrNotFound)

	members, err := s.ListOrgMembers(ctx, "o1")
	must(t, err)
	if len(members) != 2 || members[0].User.ID != "u1" || members[1].Role != domain.RoleAdmin {
		t.Fatalf("ListOrgMembers = %+v", members)
	}
	_, err = s.ListOrgMembers(ctx, "missing")
	wantErr(t, err, store.ErrNotFound)

	orgs, err := s.ListOrgsForUser(ctx, "u2")
	must(t, err)
	if len(orgs) != 1 || orgs[0].ID != "o1" || orgs[0].Role != domain.RoleAdmin {
		t.Fatalf("ListOrgsForUser = %+v", orgs)
	}
}

func testInvitations(t *testing.T, s store.Store) {
	mkUser(t, s, "u1")
	mkOrg(t, s, "o1", domain.LicenseStandard)
	mkWorkspace(t, s, "w1", "o1")
	mkWorkspace(t, s, "w2", "o1")
	n := now()
	mk := func(id, ws, email, hash string, created time.Time) *domain.Invitation {
		return &domain.Invitation{ID: id, OrgID: "o1", WorkspaceID: ws, Email: email, Role: domain.RoleMember, TokenHash: hash,
			InvitedBy: "u1", ExpiresAt: n.Add(7 * 24 * time.Hour), CreatedAt: created}
	}
	must(t, s.CreateInvitation(ctx, mk("inv1", "w1", "bob@example.com", "t1", n)))
	wantErr(t, s.CreateInvitation(ctx, mk("inv2", "w1", "bob@example.com", "t2", n)), store.ErrConflict)
	// The same email can be pending in another workspace of the same org.
	must(t, s.CreateInvitation(ctx, mk("inv2", "w2", "bob@example.com", "t2", n)))
	must(t, s.CreateInvitation(ctx, mk("inv3", "w1", "ann@example.com", "t3", n.Add(time.Second))))

	pending, err := s.GetPendingInvitation(ctx, "w1", "BOB@example.com")
	must(t, err)
	if pending.ID != "inv1" || pending.WorkspaceID != "w1" {
		t.Fatalf("GetPendingInvitation = %+v", pending)
	}
	list, err := s.ListPendingInvitations(ctx, "w1")
	must(t, err)
	if len(list) != 2 || list[0].ID != "inv3" || list[1].ID != "inv1" {
		t.Fatalf("ListPendingInvitations = %+v", list)
	}

	byToken, err := s.GetInvitationByTokenHash(ctx, "t1")
	must(t, err)
	byToken.AcceptedAt = &n
	byToken.AcceptedBy = domain.Ptr("u1")
	must(t, s.UpdateInvitation(ctx, byToken))
	_, err = s.GetPendingInvitation(ctx, "w1", "bob@example.com")
	wantErr(t, err, store.ErrNotFound)
	must(t, s.CreateInvitation(ctx, mk("inv4", "w1", "bob@example.com", "t4", n)))

	revoked, err := s.GetInvitation(ctx, "inv3")
	must(t, err)
	revoked.RevokedAt = &n
	must(t, s.UpdateInvitation(ctx, revoked))
	got, err := s.GetInvitation(ctx, "inv3")
	must(t, err)
	if got.RevokedAt == nil {
		t.Fatalf("revoked_at not stored: %+v", got)
	}
	list, err = s.ListPendingInvitations(ctx, "w1")
	must(t, err)
	if len(list) != 1 || list[0].ID != "inv4" {
		t.Fatalf("pending after accept and revoke = %+v", list)
	}
	// A revoked invitation frees the email for a new one.
	must(t, s.CreateInvitation(ctx, mk("inv5", "w1", "ann@example.com", "t5", n)))
	_, err = s.GetInvitation(ctx, "missing")
	wantErr(t, err, store.ErrNotFound)

	// A declined invitation is no longer pending for the invitee, frees the email, and stays
	// in the admin's list.
	must(t, s.DeclineInvitation(ctx, "inv4", n))
	_, err = s.GetPendingInvitation(ctx, "w1", "bob@example.com")
	wantErr(t, err, store.ErrNotFound)
	must(t, s.CreateInvitation(ctx, mk("inv6", "w1", "bob@example.com", "t6", n.Add(2*time.Second))))
	list, err = s.ListPendingInvitations(ctx, "w1")
	must(t, err)
	var declined *domain.Invitation
	for i := range list {
		if list[i].ID == "inv4" {
			declined = &list[i]
		}
	}
	if declined == nil || declined.DeclinedAt == nil {
		t.Fatalf("admin list must include the declined invitation: %+v", list)
	}
	wantErr(t, s.DeclineInvitation(ctx, "inv4", n), store.ErrNotFound) // declined
	wantErr(t, s.DeclineInvitation(ctx, "inv3", n), store.ErrNotFound) // revoked
	wantErr(t, s.DeclineInvitation(ctx, "inv1", n), store.ErrNotFound) // accepted
	wantErr(t, s.DeclineInvitation(ctx, "missing", n), store.ErrNotFound)
}

func testInvitationsForEmail(t *testing.T, s store.Store) {
	mkUser(t, s, "u1")
	mkOrg(t, s, "o1", domain.LicenseStandard)
	for _, ws := range []string{"w1", "w2", "w3", "w4"} {
		mkWorkspace(t, s, ws, "o1")
	}
	n := now()
	mk := func(id, ws, hash string, created, expires time.Time) *domain.Invitation {
		return &domain.Invitation{ID: id, OrgID: "o1", WorkspaceID: ws, Email: "bob@example.com", Role: domain.RoleMember,
			TokenHash: hash, InvitedBy: "u1", ExpiresAt: expires, CreatedAt: created}
	}
	week := 7 * 24 * time.Hour
	must(t, s.CreateInvitation(ctx, mk("inv-w1", "w1", "t1", n, n.Add(week))))
	must(t, s.CreateInvitation(ctx, mk("inv-w2", "w2", "t2", n.Add(time.Second), n.Add(week))))
	must(t, s.CreateInvitation(ctx, mk("inv-expired", "w3", "t3", n.Add(-8*24*time.Hour), n.Add(-time.Hour))))
	must(t, s.CreateInvitation(ctx, mk("inv-revoked", "w4", "t4", n, n.Add(week))))
	revoked, err := s.GetInvitation(ctx, "inv-revoked")
	must(t, err)
	revoked.RevokedAt = &n
	must(t, s.UpdateInvitation(ctx, revoked))

	got, err := s.ListInvitationsForEmail(ctx, "BOB@example.com", n)
	must(t, err)
	if len(got) != 2 || got[0].ID != "inv-w2" || got[1].ID != "inv-w1" {
		t.Fatalf("ListInvitationsForEmail = %+v", got)
	}
	none, err := s.ListInvitationsForEmail(ctx, "nobody@example.com", n)
	must(t, err)
	if none == nil || len(none) != 0 {
		t.Fatalf("no invitations must be an empty list, got %#v", none)
	}
}

func testProjects(t *testing.T, s store.Store) {
	mkUser(t, s, "u1")
	mkUser(t, s, "u2")
	n := now()
	org := &domain.Organization{ID: "o1", Name: "Ana", Slug: "ana", LicenseKind: domain.LicenseStandard, CreatedAt: n, UpdatedAt: n}
	ws := domain.Workspace{ID: "w1", OrgID: "o1", Name: "Shop", RepoURL: domain.Ptr("https://github.com/a/shop"),
		DefaultBranch: "main", CreatedAt: n, UpdatedAt: n}
	must(t, s.CreateProject(ctx, store.NewProject{Org: org, Workspace: ws, OwnerID: "u1", At: n}))

	om, err := s.GetOrgMembership(ctx, "o1", "u1")
	must(t, err)
	wm, err := s.GetWorkspaceMembership(ctx, "w1", "u1")
	must(t, err)
	if om.Role != domain.RoleOwner || wm.Role != domain.RoleOwner {
		t.Fatalf("roles: org %s workspace %s", om.Role, wm.Role)
	}
	snap, err := s.Snapshot(ctx, "w1", "u1")
	must(t, err)
	if len(snap.Threads) != 1 || snap.Threads[0].ID != domain.GeneralThreadID("w1") ||
		domain.Deref(snap.Threads[0].Title) != "General" || snap.Threads[0].CreatedBy != "u1" ||
		snap.Threads[0].Visibility != domain.VisibilityTeam {
		t.Fatalf("general = %+v", snap.Threads)
	}

	// A second project in the existing org: Org is nil.
	ws2 := domain.Workspace{ID: "w2", OrgID: "o1", Name: "Docs", DefaultBranch: "main", CreatedAt: n, UpdatedAt: n}
	must(t, s.CreateProject(ctx, store.NewProject{Workspace: ws2, OwnerID: "u1", At: n}))
	// A taken slug fails whole: no workspace is left behind.
	clash := &domain.Organization{ID: "o2", Name: "Ana", Slug: "ana", LicenseKind: domain.LicenseStandard, CreatedAt: n, UpdatedAt: n}
	ws3 := domain.Workspace{ID: "w3", OrgID: "o2", Name: "X", DefaultBranch: "main", CreatedAt: n, UpdatedAt: n}
	wantErr(t, s.CreateProject(ctx, store.NewProject{Org: clash, Workspace: ws3, OwnerID: "u2", At: n}), store.ErrConflict)
	_, err = s.GetWorkspace(ctx, "w3")
	wantErr(t, err, store.ErrNotFound)

	ws2.Name = "Handbook"
	ws2.RepoURL = domain.Ptr("git@github.com:a/docs.git")
	ws2.DefaultBranch = "trunk"
	must(t, s.UpdateWorkspace(ctx, &ws2))
	got, err := s.GetWorkspace(ctx, "w2")
	must(t, err)
	if got.Name != "Handbook" || domain.Deref(got.RepoURL) != "git@github.com:a/docs.git" || got.DefaultBranch != "trunk" {
		t.Fatalf("UpdateWorkspace = %+v", got)
	}
	wantErr(t, s.UpdateWorkspace(ctx, &domain.Workspace{ID: "missing", Name: "x", DefaultBranch: "main"}), store.ErrNotFound)

	must(t, s.PutWorkspaceMembership(ctx, &domain.WorkspaceMembership{WorkspaceID: "w1", UserID: "u2", Role: domain.RoleMember, CreatedAt: n}))
	members, err := s.ListWorkspaceMembers(ctx, "w1")
	must(t, err)
	if len(members) != 2 || members[0].User.ID != "u1" || members[0].Role != domain.RoleOwner || members[1].Role != domain.RoleMember {
		t.Fatalf("ListWorkspaceMembers = %+v", members)
	}
	_, err = s.ListWorkspaceMembers(ctx, "missing")
	wantErr(t, err, store.ErrNotFound)
}

func testAgentsWorkspaces(t *testing.T, s store.Store) {
	mkUser(t, s, "u1")
	mkOrg(t, s, "o1", domain.LicenseStandard)
	n := now()
	must(t, s.CreateAgent(ctx, &domain.Agent{ID: "a2", OrgID: "o1", Name: "B", Initials: "B", Provider: "Claude", Model: "Opus", CreatedAt: n.Add(time.Microsecond), UpdatedAt: n}))
	must(t, s.CreateAgent(ctx, &domain.Agent{ID: "a1", OrgID: "o1", Name: "A", Initials: "A", Provider: "Codex", Model: "GPT-5", Label: domain.Ptr("QA"), CreatedAt: n, UpdatedAt: n}))
	wantErr(t, s.CreateAgent(ctx, &domain.Agent{ID: "a3", OrgID: "missing", Name: "C", Initials: "C", Provider: "x", Model: "y", CreatedAt: n, UpdatedAt: n}), store.ErrNotFound)
	agents, err := s.ListAgents(ctx, "o1")
	must(t, err)
	if len(agents) != 2 || agents[0].ID != "a1" || domain.Deref(agents[0].Label) != "QA" {
		t.Fatalf("ListAgents = %+v", agents)
	}

	must(t, s.CreateIntegration(ctx, &domain.Integration{ID: "github", OrgID: "o1", Kind: "github", Name: "GitHub",
		Config: map[string]any{"repo": "payments-api"}, CreatedAt: n, UpdatedAt: n}))
	integrations, err := s.ListIntegrations(ctx, "o1")
	must(t, err)
	if len(integrations) != 1 || integrations[0].Config["repo"] != "payments-api" {
		t.Fatalf("ListIntegrations = %+v", integrations)
	}

	mkWorkspace(t, s, "w1", "o1")
	wantErr(t, s.CreateWorkspace(ctx, &domain.Workspace{ID: "w2", OrgID: "missing", Name: "x", DefaultBranch: "main", CreatedAt: n, UpdatedAt: n}), store.ErrNotFound)
	must(t, s.PutWorkspaceMembership(ctx, &domain.WorkspaceMembership{WorkspaceID: "w1", UserID: "u1", Role: domain.RoleMember, CreatedAt: n}))
	wm, err := s.ListWorkspacesForUser(ctx, "u1")
	must(t, err)
	if len(wm) != 1 || wm[0].ID != "w1" || wm[0].Role != domain.RoleMember {
		t.Fatalf("ListWorkspacesForUser = %+v", wm)
	}
}

func testApply(t *testing.T, s store.Store) {
	mkUser(t, s, "u1")
	mkOrg(t, s, "o1", domain.LicenseStandard)
	mkWorkspace(t, s, "w1", "o1")
	mkWorkspace(t, s, "w2", "o1")
	n := now()
	op := func(id string) *domain.Op {
		return &domain.Op{ID: id, Op: domain.OpTaskCreate, EntityType: "task", EntityID: "t1",
			Payload: json.RawMessage(`{"title":"A"}`), ActorID: "u1", ActorKind: domain.ActorUser, At: n}
	}

	var firstSeq int64
	must(t, s.Apply(ctx, "w1", func(ctx context.Context, tx store.Tx) error {
		seq, err := tx.NextTaskSeq(ctx)
		if err != nil {
			return err
		}
		if err := tx.PutTask(ctx, &domain.Task{ID: "t1", WorkspaceID: "w1", Seq: seq, Title: "A", Status: domain.TaskBacklog,
			CreatedBy: "u1", CreatedAt: n, UpdatedAt: n}); err != nil {
			return err
		}
		if firstSeq, err = tx.AppendOp(ctx, op("op-1")); err != nil {
			return err
		}
		return tx.AppendEvent(ctx, &domain.Event{ID: "e1", WorkspaceID: "w1", ActorID: "u1", ActorKind: domain.ActorUser,
			Verb: "task.created", Text: "created A", TaskID: domain.Ptr("t1"), CreatedAt: n})
	}))

	must(t, s.Apply(ctx, "w1", func(ctx context.Context, tx store.Tx) error {
		got, err := tx.OpByID(ctx, "op-1")
		if err != nil {
			return err
		}
		var payload map[string]string
		if err := json.Unmarshal(got.Payload, &payload); err != nil || payload["title"] != "A" || got.Seq != firstSeq {
			t.Fatalf("OpByID = %+v (payload %s)", got, got.Payload)
		}
		wantErr(t, func() error { _, err := tx.AppendOp(ctx, op("op-1")); return err }(), store.ErrConflict)
		return nil
	}))

	boom := errors.New("boom")
	err := s.Apply(ctx, "w1", func(ctx context.Context, tx store.Tx) error {
		seq, _ := tx.NextTaskSeq(ctx)
		_ = tx.PutTask(ctx, &domain.Task{ID: "t2", WorkspaceID: "w1", Seq: seq, Title: "B", Status: domain.TaskBacklog, CreatedBy: "u1", CreatedAt: n, UpdatedAt: n})
		_, _ = tx.AppendOp(ctx, op("op-rolled-back"))
		return boom
	})
	if !errors.Is(err, boom) {
		t.Fatalf("Apply must return fn's error, got %v", err)
	}
	head, err := s.HeadSeq(ctx, "w1")
	must(t, err)
	if head != firstSeq {
		t.Fatalf("failed batch moved head seq: %d != %d", head, firstSeq)
	}
	must(t, s.Apply(ctx, "w1", func(ctx context.Context, tx store.Tx) error {
		_, err := tx.GetTask(ctx, "t2")
		wantErr(t, err, store.ErrNotFound)
		seq, err := tx.NextTaskSeq(ctx)
		if err != nil || seq != 2 {
			t.Fatalf("task seq after rollback = %d, %v", seq, err)
		}
		for _, id := range []string{"op-2", "op-3"} {
			if _, err := tx.AppendOp(ctx, op(id)); err != nil {
				return err
			}
		}
		return nil
	}))
	wantErr(t, s.Apply(ctx, "missing", func(context.Context, store.Tx) error { return nil }), store.ErrNotFound)

	ops, hasMore, err := s.ListOps(ctx, "w1", 0, 2)
	must(t, err)
	if len(ops) != 2 || !hasMore || ops[0].ID != "op-1" || ops[0].ActorKind != domain.ActorUser {
		t.Fatalf("ListOps page 1 = %+v hasMore=%v", ops, hasMore)
	}
	rest, hasMore, err := s.ListOps(ctx, "w1", ops[1].Seq, 2)
	must(t, err)
	if len(rest) != 1 || hasMore || rest[0].ID != "op-3" {
		t.Fatalf("ListOps page 2 = %+v hasMore=%v", rest, hasMore)
	}
	oldest, err := s.OldestSeq(ctx, "w1")
	must(t, err)
	if oldest != 0 {
		t.Fatalf("OldestSeq = %d, want 0 with no trimming", oldest)
	}

	must(t, s.Apply(ctx, "w2", func(ctx context.Context, tx store.Tx) error {
		_, err := tx.GetTask(ctx, "t1")
		wantErr(t, err, store.ErrNotFound)
		return nil
	}))
}

// threadSet creates a team project thread, an org-visible member thread and a private
// chat whose only participant is `participant`, each with one message.
func threadSet(t *testing.T, s store.Store, wsID, participant string) {
	t.Helper()
	n := now()
	must(t, s.Apply(ctx, wsID, func(ctx context.Context, tx store.Tx) error {
		threads := []*domain.Thread{
			{ID: wsID + "-team", Kind: domain.ThreadProject, Visibility: domain.VisibilityTeam},
			{ID: wsID + "-org", Kind: domain.ThreadMember, SubjectID: domain.Ptr(participant), Visibility: domain.VisibilityOrg},
			{ID: wsID + "-private", Kind: domain.ThreadChat, Title: domain.Ptr("chat"), Visibility: domain.VisibilityPrivate},
		}
		for _, th := range threads {
			th.WorkspaceID, th.CreatedBy, th.CreatedAt, th.UpdatedAt = wsID, participant, n, n
			if err := tx.PutThread(ctx, th); err != nil {
				return err
			}
			if err := tx.PutMessage(ctx, &domain.Message{ID: th.ID + "-msg", ThreadID: th.ID, AuthorID: participant,
				AuthorKind: domain.ActorUser, Body: "hi", CreatedAt: n}); err != nil {
				return err
			}
		}
		if err := tx.PutThreadParticipant(ctx, &domain.ThreadParticipant{ThreadID: wsID + "-private", ActorID: participant,
			ActorKind: domain.ActorUser, Role: domain.ThreadRoleOwner, CreatedAt: n}); err != nil {
			return err
		}
		return tx.PutThreadRead(ctx, &domain.ThreadRead{ThreadID: wsID + "-private", UserID: participant, LastReadAt: n})
	}))
}

func threadIDs(snap *domain.Snapshot) []string {
	out := []string{}
	for _, th := range snap.Threads {
		out = append(out, th.ID)
	}
	return out
}

func sameIDs(got, want []string) bool {
	if len(got) != len(want) {
		return false
	}
	for i := range got {
		if got[i] != want[i] {
			return false
		}
	}
	return true
}

func testSnapshotVisibility(t *testing.T, s store.Store) {
	for _, u := range []string{"owner", "member", "outsider"} {
		mkUser(t, s, u)
	}
	n := now()
	for _, org := range []struct {
		id      string
		license domain.LicenseKind
	}{{"std", domain.LicenseStandard}, {"ent", domain.LicenseEnterprise}} {
		mkOrg(t, s, org.id, org.license)
		mkWorkspace(t, s, org.id+"-ws", org.id)
		for user, role := range map[string]domain.OrgRole{"owner": domain.RoleOwner, "member": domain.RoleMember, "outsider": domain.RoleMember} {
			must(t, s.PutOrgMembership(ctx, &domain.OrgMembership{OrgID: org.id, UserID: user, Role: role, CreatedAt: n}))
		}
		for _, user := range []string{"owner", "member"} {
			must(t, s.PutWorkspaceMembership(ctx, &domain.WorkspaceMembership{WorkspaceID: org.id + "-ws", UserID: user, Role: domain.RoleMember, CreatedAt: n}))
		}
		threadSet(t, s, org.id+"-ws", "member")
	}

	cases := []struct {
		ws, viewer string
		want       []string
		messages   int
	}{
		{"std-ws", "member", []string{"std-ws-org", "std-ws-private", "std-ws-team"}, 3},
		{"std-ws", "owner", []string{"std-ws-org", "std-ws-team"}, 2},
		{"std-ws", "outsider", []string{"std-ws-org"}, 1},
		// Enterprise widens private visibility to owners and admins only.
		{"ent-ws", "owner", []string{"ent-ws-org", "ent-ws-private", "ent-ws-team"}, 3},
		{"ent-ws", "outsider", []string{"ent-ws-org"}, 1},
	}
	for _, c := range cases {
		snap, err := s.Snapshot(ctx, c.ws, c.viewer)
		must(t, err)
		if got := threadIDs(snap); !sameIDs(got, c.want) || len(snap.Messages) != c.messages {
			t.Errorf("%s as %s: threads %v messages %d, want %v and %d", c.ws, c.viewer, got, len(snap.Messages), c.want, c.messages)
		}
		for _, p := range snap.ThreadParticipants {
			if !contains(c.want, p.ThreadID) {
				t.Errorf("%s as %s: participant of invisible thread %s leaked", c.ws, c.viewer, p.ThreadID)
			}
		}
		if len(snap.Users) != 3 {
			t.Errorf("%s: users = %d, want the 3 org members", c.ws, len(snap.Users))
		}
	}
	memberSnap, err := s.Snapshot(ctx, "std-ws", "member")
	must(t, err)
	ownerSnap, err := s.Snapshot(ctx, "std-ws", "owner")
	must(t, err)
	if len(memberSnap.ThreadReads) != 1 || len(ownerSnap.ThreadReads) != 0 {
		t.Errorf("thread reads must be the viewer's own: member %d, owner %d", len(memberSnap.ThreadReads), len(ownerSnap.ThreadReads))
	}
	_, err = s.Snapshot(ctx, "missing", "member")
	wantErr(t, err, store.ErrNotFound)
}

func contains(list []string, v string) bool {
	for _, x := range list {
		if x == v {
			return true
		}
	}
	return false
}

func testSeed(t *testing.T, s store.Store) {
	mkUser(t, s, "seed-owner")
	mkUser(t, s, "seed-member")
	must(t, seed.Run(ctx, s, now(), "seed-owner"))
	must(t, seed.Run(ctx, s, now(), "seed-owner", "seed-member"))
	wantErr(t, seed.Run(ctx, s, now(), "seed-missing"), store.ErrNotFound)

	snap, err := s.Snapshot(ctx, seed.WorkspaceID, "seed-owner")
	must(t, err)
	if snap.Workspace.Name != seed.WorkspaceName || snap.Org.Name != seed.OrgName {
		t.Fatalf("seed names: workspace %q org %q", snap.Workspace.Name, snap.Org.Name)
	}
	if len(snap.Users) != 2 || len(snap.Agents) != 0 || len(snap.Tasks) != 0 || len(snap.Threads) != 1 ||
		len(snap.Events) != 0 || len(snap.Integrations) != 0 {
		t.Fatalf("seed invented content: users %d agents %d tasks %d threads %d events %d integrations %d",
			len(snap.Users), len(snap.Agents), len(snap.Tasks), len(snap.Threads), len(snap.Events), len(snap.Integrations))
	}
	owner, err := s.GetOrgMembership(ctx, seed.OrgID, "seed-owner")
	must(t, err)
	member, err := s.GetOrgMembership(ctx, seed.OrgID, "seed-member")
	must(t, err)
	if owner.Role != domain.RoleOwner || member.Role != domain.RoleMember {
		t.Fatalf("roles: owner %s member %s", owner.Role, member.Role)
	}
	general := snap.Threads[0]
	if general.ID != domain.GeneralThreadID(seed.WorkspaceID) || general.Kind != domain.ThreadProject ||
		general.Visibility != domain.VisibilityTeam || general.Title == nil || *general.Title != seed.GeneralTitle ||
		general.CreatedBy != "seed-owner" {
		t.Fatalf("general channel = %+v", general)
	}
	memberSnap, err := s.Snapshot(ctx, seed.WorkspaceID, "seed-member")
	must(t, err)
	if len(memberSnap.Threads) != 1 || memberSnap.Threads[0].ID != general.ID {
		t.Fatalf("a member does not see General: %+v", memberSnap.Threads)
	}
}

func testTasksByBranch(t *testing.T, s store.Store) {
	mkUser(t, s, "u1")
	mkOrg(t, s, "o1", domain.LicenseStandard)
	mkWorkspace(t, s, "w1", "o1")
	mkWorkspace(t, s, "w2", "o1")
	n := now()
	must(t, s.Apply(ctx, "w1", func(ctx context.Context, tx store.Tx) error {
		for i, b := range []string{"feat/x", "feat/y", "feat/y"} {
			seq, err := tx.NextTaskSeq(ctx)
			if err != nil {
				return err
			}
			id := fmt.Sprintf("tb%d", i)
			if err := tx.PutTask(ctx, &domain.Task{ID: id, WorkspaceID: "w1", Seq: seq, Title: id, Status: domain.TaskBacklog,
				Branch: domain.Ptr(b), CreatedBy: "u1", CreatedAt: n, UpdatedAt: n}); err != nil {
				return err
			}
		}
		x, err := tx.TaskIDsByBranch(ctx, "feat/x")
		if err != nil || len(x) != 1 || x[0] != "tb0" {
			t.Fatalf("feat/x = %v, %v", x, err)
		}
		y, _ := tx.TaskIDsByBranch(ctx, "feat/y")
		none, _ := tx.TaskIDsByBranch(ctx, "nope")
		if len(y) != 2 || len(none) != 0 {
			t.Fatalf("feat/y = %v, nope = %v", y, none)
		}
		return nil
	}))
	must(t, s.Apply(ctx, "w2", func(ctx context.Context, tx store.Tx) error {
		other, _ := tx.TaskIDsByBranch(ctx, "feat/x")
		if len(other) != 0 {
			t.Fatalf("w2 sees w1's tasks: %v", other)
		}
		return nil
	}))
}

func testMembershipAndDeletion(t *testing.T, s store.Store) {
	for _, id := range []string{"u1", "u2", "u3"} {
		mkUser(t, s, id)
	}
	n := now()
	org := &domain.Organization{ID: "o1", Name: "O", Slug: "o", LicenseKind: domain.LicenseStandard, CreatedAt: n, UpdatedAt: n}
	must(t, s.CreateProject(ctx, store.NewProject{Org: org, OwnerID: "u1", At: n,
		Workspace: domain.Workspace{ID: "w1", OrgID: "o1", Name: "A", DefaultBranch: "main", CreatedAt: n, UpdatedAt: n}}))
	must(t, s.CreateProject(ctx, store.NewProject{OwnerID: "u1", At: n,
		Workspace: domain.Workspace{ID: "w2", OrgID: "o1", Name: "B", DefaultBranch: "main", CreatedAt: n, UpdatedAt: n}}))
	for _, m := range []struct{ ws, user string }{{"w1", "u2"}, {"w2", "u2"}, {"w1", "u3"}} {
		must(t, s.PutOrgMembership(ctx, &domain.OrgMembership{OrgID: "o1", UserID: m.user, Role: domain.RoleMember, CreatedAt: n}))
		must(t, s.PutWorkspaceMembership(ctx, &domain.WorkspaceMembership{WorkspaceID: m.ws, UserID: m.user, Role: domain.RoleMember, CreatedAt: n}))
	}
	title := "Team"
	must(t, s.Apply(ctx, "w1", func(ctx context.Context, tx store.Tx) error {
		must(t, tx.PutThread(ctx, &domain.Thread{ID: "g1", WorkspaceID: "w1", Kind: domain.ThreadChat, Title: &title,
			Visibility: domain.VisibilityPrivate, CreatedBy: "u1", CreatedAt: n, UpdatedAt: n}))
		must(t, tx.PutThread(ctx, &domain.Thread{ID: "dm", WorkspaceID: "w1", Kind: domain.ThreadChat,
			Visibility: domain.VisibilityPrivate, CreatedBy: "u1", CreatedAt: n, UpdatedAt: n}))
		for i, id := range []string{"u2", "u1", "u3"} {
			role := domain.ThreadRoleWatcher
			if id == "u1" {
				role = domain.ThreadRoleOwner
			}
			must(t, tx.PutThreadParticipant(ctx, &domain.ThreadParticipant{ThreadID: "g1", ActorID: id, ActorKind: domain.ActorUser,
				Role: role, CreatedAt: n.Add(time.Duration(i) * time.Second)}))
		}
		must(t, tx.PutThreadParticipant(ctx, &domain.ThreadParticipant{ThreadID: "dm", ActorID: "u2", ActorKind: domain.ActorUser,
			Role: domain.ThreadRoleOwner, CreatedAt: n}))
		must(t, tx.PutMessage(ctx, &domain.Message{ID: "m1", ThreadID: "g1", AuthorID: "u1", AuthorKind: domain.ActorUser,
			Body: "hi", CreatedAt: n}))

		parts, err := tx.ListThreadParticipants(ctx, "g1")
		must(t, err)
		if len(parts) != 3 || parts[0].ActorID != "u2" || parts[1].ActorID != "u1" || parts[2].ActorID != "u3" {
			t.Fatalf("ListThreadParticipants = %+v", parts)
		}
		groups, err := tx.GroupThreadsWithParticipant(ctx, "u2")
		must(t, err)
		if len(groups) != 1 || groups[0] != "g1" {
			t.Fatalf("GroupThreadsWithParticipant = %v (a one-to-one chat is not a group)", groups)
		}
		must(t, tx.DeleteThread(ctx, "g1"))
		if _, err := tx.GetThread(ctx, "g1"); !errors.Is(err, store.ErrNotFound) {
			t.Fatalf("thread after delete: %v", err)
		}
		if _, err := tx.GetMessage(ctx, "m1"); !errors.Is(err, store.ErrNotFound) {
			t.Fatalf("message after delete: %v", err)
		}
		parts, err = tx.ListThreadParticipants(ctx, "g1")
		must(t, err)
		if len(parts) != 0 {
			t.Fatalf("participants after delete = %+v", parts)
		}
		// u2 is still in w2: the org membership stays.
		return tx.RemoveWorkspaceMember(ctx, "u2")
	}))
	if _, err := s.GetWorkspaceMembership(ctx, "w1", "u2"); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("workspace membership after remove: %v", err)
	}
	if _, err := s.GetOrgMembership(ctx, "o1", "u2"); err != nil {
		t.Fatalf("org membership with another project left: %v", err)
	}
	// u3 has no other project in o1: the org membership goes too.
	must(t, s.Apply(ctx, "w1", func(ctx context.Context, tx store.Tx) error { return tx.RemoveWorkspaceMember(ctx, "u3") }))
	if _, err := s.GetOrgMembership(ctx, "o1", "u3"); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("org membership after last project: %v", err)
	}

	must(t, s.DeleteWorkspace(ctx, "w1"))
	if _, err := s.GetWorkspace(ctx, "w1"); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("workspace after delete: %v", err)
	}
	if _, err := s.GetWorkspaceMembership(ctx, "w1", "u1"); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("membership after delete: %v", err)
	}
	if list, err := s.ListWorkspacesForUser(ctx, "u1"); err != nil || len(list) != 1 || list[0].ID != "w2" {
		t.Fatalf("workspaces after delete = %+v, %v", list, err)
	}
	wantErr(t, s.DeleteWorkspace(ctx, "w1"), store.ErrNotFound)
}

func testLabels(t *testing.T, s store.Store) {
	mkUser(t, s, "u1")
	mkOrg(t, s, "o1", domain.LicenseStandard)
	mkWorkspace(t, s, "w1", "o1")
	mkWorkspace(t, s, "w2", "o1")
	n := now()
	must(t, s.Apply(ctx, "w1", func(ctx context.Context, tx store.Tx) error {
		seq, err := tx.NextTaskSeq(ctx)
		if err != nil {
			return err
		}
		if err := tx.PutTask(ctx, &domain.Task{ID: "tl1", WorkspaceID: "w1", Seq: seq, Title: "Login", Status: domain.TaskBacklog,
			Priority: domain.PriorityHigh, DueDate: domain.Ptr("2026-07-02"), CreatedBy: "u1", CreatedAt: n, UpdatedAt: n}); err != nil {
			return err
		}
		if err := tx.PutLabel(ctx, &domain.Label{ID: "l1", WorkspaceID: "w1", Name: "Backend", Color: domain.LabelBlue, CreatedBy: "u1", CreatedAt: n}); err != nil {
			return err
		}
		if err := tx.PutLabel(ctx, &domain.Label{ID: "l2", WorkspaceID: "w1", Name: "QA", Color: domain.LabelGreen, CreatedBy: "u1", CreatedAt: n}); err != nil {
			return err
		}
		if err := tx.PutTaskLabel(ctx, &domain.TaskLabel{TaskID: "tl1", LabelID: "l1", CreatedAt: n}); err != nil {
			return err
		}
		if err := tx.PutTaskLabel(ctx, &domain.TaskLabel{TaskID: "tl1", LabelID: "l2", CreatedAt: n}); err != nil {
			return err
		}
		byName, err := tx.LabelByName(ctx, "backend")
		if err != nil || byName.ID != "l1" {
			t.Fatalf("LabelByName(backend) = %+v, %v", byName, err)
		}
		if _, err := tx.LabelByName(ctx, "nope"); !errors.Is(err, store.ErrNotFound) {
			t.Fatalf("LabelByName(nope) err = %v", err)
		}
		count, err := tx.CountLabels(ctx)
		if err != nil || count != 2 {
			t.Fatalf("CountLabels = %d, %v", count, err)
		}
		if _, err := tx.GetTaskLabel(ctx, "tl1", "l2"); err != nil {
			t.Fatalf("GetTaskLabel = %v", err)
		}
		if err := tx.DeleteLabel(ctx, "l2"); err != nil {
			return err
		}
		if _, err := tx.GetLabel(ctx, "l2"); !errors.Is(err, store.ErrNotFound) {
			t.Fatalf("deleted label still there: %v", err)
		}
		if _, err := tx.GetTaskLabel(ctx, "tl1", "l2"); !errors.Is(err, store.ErrNotFound) {
			t.Fatalf("task_labels row survived its label: %v", err)
		}
		task, err := tx.GetTask(ctx, "tl1")
		if err != nil {
			return err
		}
		if task.Priority != domain.PriorityHigh || task.DueDate == nil || *task.DueDate != "2026-07-02" {
			t.Fatalf("task = %+v", task)
		}
		task.DueDate = nil
		return tx.PutTask(ctx, task)
	}))

	snap, err := s.Snapshot(ctx, "w1", "u1")
	must(t, err)
	if len(snap.Labels) != 1 || snap.Labels[0].Name != "Backend" {
		t.Fatalf("labels = %+v", snap.Labels)
	}
	if len(snap.TaskLabels) != 1 || snap.TaskLabels[0].LabelID != "l1" {
		t.Fatalf("taskLabels = %+v", snap.TaskLabels)
	}
	if len(snap.Tasks) != 1 || snap.Tasks[0].DueDate != nil || snap.Tasks[0].Priority != domain.PriorityHigh {
		t.Fatalf("tasks = %+v", snap.Tasks)
	}

	must(t, s.Apply(ctx, "w2", func(ctx context.Context, tx store.Tx) error {
		// The store pins labels to its own workspace and refuses another workspace's label.
		if err := tx.PutLabel(ctx, &domain.Label{ID: "l3", WorkspaceID: "w1", Name: "Mine", Color: domain.LabelRed, CreatedBy: "u1", CreatedAt: n}); err != nil {
			return err
		}
		if l, err := tx.GetLabel(ctx, "l3"); err != nil || l.WorkspaceID != "w2" {
			t.Fatalf("label written from w2 = %+v, %v", l, err)
		}
		seq, err := tx.NextTaskSeq(ctx)
		if err != nil {
			return err
		}
		if err := tx.PutTask(ctx, &domain.Task{ID: "tw2", WorkspaceID: "w2", Seq: seq, Title: "Other", Status: domain.TaskBacklog,
			CreatedBy: "u1", CreatedAt: n, UpdatedAt: n}); err != nil {
			return err
		}
		if err := tx.PutTaskLabel(ctx, &domain.TaskLabel{TaskID: "tw2", LabelID: "l1", CreatedAt: n}); !errors.Is(err, store.ErrNotFound) {
			t.Fatalf("w2 task took w1's label: %v", err)
		}
		if _, err := tx.GetLabel(ctx, "l1"); !errors.Is(err, store.ErrNotFound) {
			t.Fatalf("w2 sees w1's label: %v", err)
		}
		if _, err := tx.LabelByName(ctx, "Backend"); !errors.Is(err, store.ErrNotFound) {
			t.Fatalf("w2 finds w1's label by name: %v", err)
		}
		return nil
	}))
}

func testPullRequests(t *testing.T, s store.Store) {
	mkUser(t, s, "u1")
	mkOrg(t, s, "o1", domain.LicenseStandard)
	mkWorkspace(t, s, "w1", "o1")
	mkWorkspace(t, s, "w2", "o1")
	n := now()
	sha := strings.Repeat("a", 40)
	must(t, s.Apply(ctx, "w1", func(ctx context.Context, tx store.Tx) error {
		for _, id := range []string{"t1", "t2"} {
			seq, err := tx.NextTaskSeq(ctx)
			if err != nil {
				return err
			}
			if err := tx.PutTask(ctx, &domain.Task{ID: id, WorkspaceID: "w1", Seq: seq, Title: id, Status: domain.TaskBacklog, CreatedBy: "u1", CreatedAt: n, UpdatedAt: n}); err != nil {
				return err
			}
		}
		for i, pr := range []struct {
			id, task, branch string
			state            domain.PrState
		}{{"pr1", "t1", "feat/a", domain.PrClosed}, {"pr2", "t1", "feat/a", domain.PrOpen}, {"pr3", "t2", "feat/b", domain.PrMerged}} {
			num, err := tx.NextPullRequestNumber(ctx)
			if err != nil {
				return err
			}
			if num != i+1 {
				t.Fatalf("number = %d, want %d", num, i+1)
			}
			if err := tx.PutPullRequest(ctx, &domain.PullRequest{ID: pr.id, WorkspaceID: "w1", Number: num, Title: pr.id, State: pr.state,
				AuthorID: "u1", TaskID: domain.Ptr(pr.task), Branch: pr.branch, Base: "main", HeadSha: sha, CreatedAt: n, UpdatedAt: n}); err != nil {
				return err
			}
		}
		got, err := tx.GetPullRequest(ctx, "pr2")
		if err != nil || got.Branch != "feat/a" || got.Base != "main" || got.HeadSha != sha || got.Number != 2 {
			t.Fatalf("get = %+v, %v", got, err)
		}
		byTask, _ := tx.PullRequestsByTask(ctx, "t1")
		if len(byTask) != 2 || byTask[0].ID != "pr2" || byTask[1].ID != "pr1" {
			t.Fatalf("by task = %+v", byTask)
		}
		openA, _ := tx.OpenPullRequestsByBranch(ctx, "feat/a")
		openB, _ := tx.OpenPullRequestsByBranch(ctx, "feat/b")
		if len(openA) != 1 || openA[0].ID != "pr2" || len(openB) != 0 {
			t.Fatalf("open by branch = %+v / %+v", openA, openB)
		}
		got.HeadSha = strings.Repeat("b", 40)
		got.State = domain.PrDraft
		if err := tx.PutPullRequest(ctx, got); err != nil {
			return err
		}
		if again, _ := tx.GetPullRequest(ctx, "pr2"); again.HeadSha != got.HeadSha || again.State != domain.PrDraft {
			t.Fatalf("update = %+v", again)
		}
		if err := tx.PutReviewDecision(ctx, &domain.ReviewDecision{ID: "rd1", WorkspaceID: "w1", PrID: domain.Ptr("pr2"), CommitSha: sha,
			Decision: domain.ReviewRejected, ActorID: "u1", Note: domain.Ptr("fix it"), CreatedAt: n}); err != nil {
			return err
		}
		th := &domain.Thread{ID: "thread-task-t1", WorkspaceID: "w1", Kind: domain.ThreadTask, SubjectID: domain.Ptr("t1"), Visibility: domain.VisibilityTeam, CreatedBy: "u1", CreatedAt: n, UpdatedAt: n}
		if err := tx.PutThread(ctx, th); err != nil {
			return err
		}
		anchor := &domain.MessageAnchor{FilePath: "src/a.go", Line: 12, Side: "new", CommitSha: sha}
		if err := tx.PutMessage(ctx, &domain.Message{ID: "m1", ThreadID: th.ID, AuthorID: "u1", AuthorKind: domain.ActorUser, Body: "why?", Anchor: anchor, CreatedAt: n}); err != nil {
			return err
		}
		if err := tx.PutMessage(ctx, &domain.Message{ID: "m2", ThreadID: th.ID, AuthorID: "u1", AuthorKind: domain.ActorUser, Body: "plain", CreatedAt: n}); err != nil {
			return err
		}
		m1, err := tx.GetMessage(ctx, "m1")
		if err != nil || m1.Anchor == nil || *m1.Anchor != *anchor {
			t.Fatalf("anchored = %+v, %v", m1, err)
		}
		if m2, _ := tx.GetMessage(ctx, "m2"); m2.Anchor != nil {
			t.Fatalf("plain message has an anchor: %+v", m2.Anchor)
		}
		return nil
	}))
	snap, err := s.Snapshot(ctx, "w1", "u1")
	must(t, err)
	if len(snap.PullRequests) != 3 || snap.PullRequests[1].Branch != "feat/a" {
		t.Fatalf("snapshot prs = %+v", snap.PullRequests)
	}
	if len(snap.ReviewDecisions) != 1 || snap.ReviewDecisions[0].PrID == nil || *snap.ReviewDecisions[0].PrID != "pr2" || snap.ReviewDecisions[0].FilePath != nil {
		t.Fatalf("snapshot decisions = %+v", snap.ReviewDecisions)
	}
	must(t, s.Apply(ctx, "w2", func(ctx context.Context, tx store.Tx) error {
		if _, err := tx.GetPullRequest(ctx, "pr2"); !errors.Is(err, store.ErrNotFound) {
			t.Fatalf("w2 sees w1's pull request: %v", err)
		}
		if n, _ := tx.NextPullRequestNumber(ctx); n != 1 {
			t.Fatalf("w2 number = %d", n)
		}
		return nil
	}))
}

func mkSummaryWorkspaces(t *testing.T, s store.Store, ids ...string) {
	t.Helper()
	mkOrg(t, s, "o1", domain.LicenseStandard)
	for _, id := range ids {
		mkWorkspace(t, s, id, "o1")
	}
}

func testSummaryUpsertAndGet(t *testing.T, s store.Store) {
	mkSummaryWorkspaces(t, s, "w1")
	key := store.SummaryKey{Scope: domain.SummaryScopeAgent, SubjectID: "run1"}
	_, err := s.GetSummary(ctx, "w1", key)
	wantErr(t, err, store.ErrNotFound)

	n := now()
	sum := &domain.Summary{ID: "s1", WorkspaceID: "w1", Scope: domain.SummaryScopeAgent, SubjectID: "run1",
		Headline: "Fixing login", Status: domain.SummaryFresh, InputHash: domain.Ptr("h1"), SourceSeq: 7,
		Bullets: []domain.SummaryBullet{{Text: "edited auth.go", Source: domain.SummarySource{Type: domain.SourceAgentRun, ID: "run1"}}},
		Model:   domain.Ptr("m1"), TokensIn: 10, TokensOut: 5, GeneratedAt: domain.Ptr(n)}
	must(t, s.PutSummary(ctx, sum))
	got, err := s.GetSummary(ctx, "w1", key)
	must(t, err)
	if got.ID != "s1" || got.Headline != "Fixing login" || got.SourceSeq != 7 || got.TokensIn != 10 || got.TokensOut != 5 ||
		len(got.Bullets) != 1 || got.Bullets[0].Source.Type != domain.SourceAgentRun || got.Bullets[0].Source.ID != "run1" ||
		domain.Deref(got.InputHash) != "h1" || domain.Deref(got.Model) != "m1" || got.GeneratedAt == nil || !got.GeneratedAt.Equal(n) || got.DirtyAt != nil {
		t.Fatalf("GetSummary = %+v", got)
	}

	// Same workspace+scope+subject with another id: upsert, one row.
	again := *sum
	again.ID = "s2"
	again.Headline = "Login fixed"
	again.Bullets = nil
	again.SourceSeq = 9
	must(t, s.PutSummary(ctx, &again))
	got, err = s.GetSummary(ctx, "w1", key)
	must(t, err)
	if got.Headline != "Login fixed" || got.SourceSeq != 9 || len(got.Bullets) != 0 {
		t.Fatalf("after upsert = %+v", got)
	}
	list, err := s.ListSummaries(ctx, "w1")
	must(t, err)
	if len(list) != 1 {
		t.Fatalf("ListSummaries = %+v", list)
	}
}

func testMarkStaleCreatesAndKeepsDirtyAt(t *testing.T, s store.Store) {
	mkSummaryWorkspaces(t, s, "w1")
	keys := []store.SummaryKey{{Scope: domain.SummaryScopeBranch, SubjectID: "feat/a"}, {Scope: domain.SummaryScopeTeam, SubjectID: "w1"}}
	first := now()
	changed, err := s.MarkSummariesStale(ctx, "w1", keys, first)
	must(t, err)
	if len(changed) != 2 || changed[0] != keys[0] || changed[1] != keys[1] {
		t.Fatalf("first mark changed = %v", changed)
	}
	// Already stale: nothing changes.
	changed, err = s.MarkSummariesStale(ctx, "w1", keys, first.Add(time.Hour))
	must(t, err)
	if len(changed) != 0 {
		t.Fatalf("second mark changed = %v", changed)
	}
	for _, k := range keys {
		got, err := s.GetSummary(ctx, "w1", k)
		must(t, err)
		if got.Status != domain.SummaryStale || got.Headline != "" || got.DirtyAt == nil || !got.DirtyAt.Equal(first) {
			t.Fatalf("stale %v = %+v", k, got)
		}
	}
	// A fresh summary marked stale keeps its content and gets a dirty_at.
	fresh := &domain.Summary{ID: "s9", WorkspaceID: "w1", Scope: domain.SummaryScopeAgent, SubjectID: "run1", Headline: "H", Status: domain.SummaryFresh}
	must(t, s.PutSummary(ctx, fresh))
	at := first.Add(2 * time.Hour)
	run1 := store.SummaryKey{Scope: domain.SummaryScopeAgent, SubjectID: "run1"}
	changed, err = s.MarkSummariesStale(ctx, "w1", []store.SummaryKey{run1, keys[0]}, at)
	must(t, err)
	if len(changed) != 1 || changed[0] != run1 {
		t.Fatalf("fresh+stale mark changed = %v", changed)
	}
	got, err := s.GetSummary(ctx, "w1", store.SummaryKey{Scope: domain.SummaryScopeAgent, SubjectID: "run1"})
	must(t, err)
	if got.Headline != "H" || got.Status != domain.SummaryStale || got.DirtyAt == nil || !got.DirtyAt.Equal(at) {
		t.Fatalf("fresh then stale = %+v", got)
	}
}

func testListStaleAcrossWorkspaces(t *testing.T, s store.Store) {
	mkSummaryWorkspaces(t, s, "w1", "w2")
	n := now()
	_, err := s.MarkSummariesStale(ctx, "w1", []store.SummaryKey{{Scope: domain.SummaryScopeTeam, SubjectID: "w1"}}, n)
	must(t, err)
	_, err = s.MarkSummariesStale(ctx, "w2", []store.SummaryKey{{Scope: domain.SummaryScopeTeam, SubjectID: "w2"}}, n)
	must(t, err)
	must(t, s.PutSummary(ctx, &domain.Summary{ID: "sf", WorkspaceID: "w1", Scope: domain.SummaryScopeAgent, SubjectID: "r1", Headline: "x", Status: domain.SummaryFresh}))
	stale, err := s.ListStaleSummaries(ctx)
	must(t, err)
	if len(stale) != 2 {
		t.Fatalf("ListStaleSummaries = %+v", stale)
	}
	seen := map[string]bool{}
	for _, x := range stale {
		if x.Status != domain.SummaryStale {
			t.Fatalf("not stale: %+v", x)
		}
		seen[x.WorkspaceID] = true
	}
	if !seen["w1"] || !seen["w2"] {
		t.Fatalf("workspaces = %v", seen)
	}
}

func testReplaceOpenAttention(t *testing.T, s store.Store) {
	mkSummaryWorkspaces(t, s, "w1")
	t0 := now()
	item := func(id string, kind domain.AttentionKind, src string, sev domain.Severity, at time.Time) domain.AttentionItem {
		return domain.AttentionItem{ID: id, WorkspaceID: "w1", Kind: kind, Reason: "r " + id,
			Source: domain.SummarySource{Type: domain.SourceAgentRun, ID: src}, Severity: sev, CreatedAt: at}
	}
	a := item("a", domain.AttentionAgentWaiting, "ra", domain.SeverityLow, t0)
	b := item("b", domain.AttentionAgentBlocked, "rb", domain.SeverityHigh, t0)
	must(t, s.ReplaceOpenAttention(ctx, "w1", []domain.AttentionItem{a, b}, t0))
	open, err := s.ListOpenAttention(ctx, "w1")
	must(t, err)
	if len(open) != 2 || open[0].ID != "b" || open[1].ID != "a" {
		t.Fatalf("open = %+v", open)
	}

	t1 := t0.Add(time.Hour)
	b2 := item("b-new-id", domain.AttentionAgentBlocked, "rb", domain.SeverityMedium, t1)
	b2.Reason = "updated"
	c := item("c", domain.AttentionTaskStalled, "tc", domain.SeverityLow, t1)
	must(t, s.ReplaceOpenAttention(ctx, "w1", []domain.AttentionItem{b2, c}, t1))
	open, err = s.ListOpenAttention(ctx, "w1")
	must(t, err)
	if len(open) != 2 {
		t.Fatalf("open = %+v", open)
	}
	byID := map[string]domain.AttentionItem{}
	for _, o := range open {
		byID[o.ID] = o
	}
	gb, gc := byID["b"], byID["c"]
	if gb.ID == "" || !gb.CreatedAt.Equal(t0) || gb.Reason != "updated" || gb.Severity != domain.SeverityMedium || gb.ResolvedAt != nil {
		t.Fatalf("b = %+v", gb)
	}
	if gc.ID == "" || !gc.CreatedAt.Equal(t1) {
		t.Fatalf("c = %+v", gc)
	}
	if _, ok := byID["a"]; ok {
		t.Fatalf("a still open: %+v", open)
	}
	// Reopening a resolved source creates a new item.
	must(t, s.ReplaceOpenAttention(ctx, "w1", nil, t1.Add(time.Hour)))
	open, err = s.ListOpenAttention(ctx, "w1")
	must(t, err)
	if len(open) != 0 {
		t.Fatalf("open after clear = %+v", open)
	}
	a3 := item("a3", domain.AttentionAgentWaiting, "ra", domain.SeverityLow, t1.Add(2*time.Hour))
	must(t, s.ReplaceOpenAttention(ctx, "w1", []domain.AttentionItem{a3}, t1.Add(2*time.Hour)))
	open, err = s.ListOpenAttention(ctx, "w1")
	must(t, err)
	if len(open) != 1 || open[0].ID != "a3" {
		t.Fatalf("reopened = %+v", open)
	}
}

func testAgentRunNullableAgentAndNewFields(t *testing.T, s store.Store) {
	mkUser(t, s, "u1")
	mkSummaryWorkspaces(t, s, "w1")
	n := now()
	last := n.Add(time.Minute)
	must(t, s.Apply(ctx, "w1", func(ctx context.Context, tx store.Tx) error {
		return tx.PutAgentRun(ctx, &domain.AgentRun{ID: "run1", WorkspaceID: "w1", Status: domain.RunRunning,
			CLI: domain.Ptr("claude"), Branch: domain.Ptr("feat/a"), StartedBy: domain.Ptr("u1"),
			Diffstat:       []domain.DiffstatEntry{{Path: "a.go", Additions: 3, Deletions: 1}},
			LastActivityAt: domain.Ptr(last), StartedAt: domain.Ptr(n), CreatedAt: n, UpdatedAt: n})
	}))
	runs, err := s.ListAgentRuns(ctx, "w1")
	must(t, err)
	if len(runs) != 1 {
		t.Fatalf("runs = %+v", runs)
	}
	r := runs[0]
	if r.AgentID != nil || domain.Deref(r.CLI) != "claude" || domain.Deref(r.Branch) != "feat/a" || domain.Deref(r.StartedBy) != "u1" ||
		len(r.Diffstat) != 1 || r.Diffstat[0] != (domain.DiffstatEntry{Path: "a.go", Additions: 3, Deletions: 1}) ||
		r.LastActivityAt == nil || !r.LastActivityAt.Equal(last) {
		t.Fatalf("run = %+v", r)
	}
	// Update path keeps working and can clear diffstat.
	must(t, s.Apply(ctx, "w1", func(ctx context.Context, tx store.Tx) error {
		run, err := tx.GetAgentRun(ctx, "run1")
		if err != nil {
			return err
		}
		if len(run.Diffstat) != 1 {
			t.Fatalf("GetAgentRun diffstat = %+v", run.Diffstat)
		}
		run.Status = domain.RunSucceeded
		run.Diffstat = nil
		run.Error = domain.Ptr("boom")
		run.LastActivityAt = domain.Ptr(last.Add(time.Minute))
		run.FinishedAt = domain.Ptr(last.Add(time.Minute))
		return tx.PutAgentRun(ctx, run)
	}))
	runs, err = s.ListAgentRuns(ctx, "w1")
	must(t, err)
	if runs[0].Status != domain.RunSucceeded || len(runs[0].Diffstat) != 0 || domain.Deref(runs[0].CLI) != "claude" ||
		domain.Deref(runs[0].Error) != "boom" || runs[0].FinishedAt == nil ||
		runs[0].LastActivityAt == nil || !runs[0].LastActivityAt.Equal(last.Add(time.Minute)) {
		t.Fatalf("after update = %+v", runs[0])
	}
}

func testSummaryFacts(t *testing.T, s store.Store) {
	mkUser(t, s, "u1")
	mkSummaryWorkspaces(t, s, "w1", "w2")
	n := now()
	sha := strings.Repeat("a", 40)
	must(t, s.Apply(ctx, "w1", func(ctx context.Context, tx store.Tx) error {
		for i, tk := range []struct {
			id     string
			branch *string
		}{{"t1", domain.Ptr("feat/a")}, {"t2", nil}, {"t3", nil}} {
			if err := tx.PutTask(ctx, &domain.Task{ID: tk.id, WorkspaceID: "w1", Seq: i + 1, Title: tk.id, Status: domain.TaskBacklog,
				Branch: tk.branch, CreatedBy: "u1", CreatedAt: n, UpdatedAt: n}); err != nil {
				return err
			}
		}
		if err := tx.PutChecklistItem(ctx, &domain.ChecklistItem{ID: "c1", TaskID: "t1", Text: "x", Position: 0, CreatedAt: n, UpdatedAt: n}); err != nil {
			return err
		}
		if err := tx.PutPullRequest(ctx, &domain.PullRequest{ID: "pr1", WorkspaceID: "w1", Number: 1, Title: "pr", State: domain.PrOpen,
			AuthorID: "u1", TaskID: domain.Ptr("t1"), Branch: "feat/a", Base: "main", HeadSha: sha, CreatedAt: n, UpdatedAt: n}); err != nil {
			return err
		}
		if err := tx.PutReviewDecision(ctx, &domain.ReviewDecision{ID: "rd1", WorkspaceID: "w1", PrID: domain.Ptr("pr1"), CommitSha: sha,
			Decision: domain.ReviewRejected, ActorID: "u1", CreatedAt: n}); err != nil {
			return err
		}
		// Only team and org task threads count: private task threads and chats never appear.
		threads := []*domain.Thread{
			{ID: "th-task", Kind: domain.ThreadTask, SubjectID: domain.Ptr("t1"), Visibility: domain.VisibilityTeam},
			{ID: "th-task-org", Kind: domain.ThreadTask, SubjectID: domain.Ptr("t2"), Visibility: domain.VisibilityOrg},
			{ID: "th-task-private", Kind: domain.ThreadTask, SubjectID: domain.Ptr("t3"), Visibility: domain.VisibilityPrivate},
			{ID: "th-chat", Kind: domain.ThreadChat, Title: domain.Ptr("chat"), Visibility: domain.VisibilityPrivate},
		}
		for _, th := range threads {
			th.WorkspaceID, th.CreatedBy, th.CreatedAt, th.UpdatedAt = "w1", "u1", n, n
			if err := tx.PutThread(ctx, th); err != nil {
				return err
			}
			if err := tx.PutMessage(ctx, &domain.Message{ID: th.ID + "-msg", ThreadID: th.ID, AuthorID: "u1",
				AuthorKind: domain.ActorUser, Body: "hi", CreatedAt: n}); err != nil {
				return err
			}
		}
		return nil
	}))
	must(t, s.Apply(ctx, "w2", func(ctx context.Context, tx store.Tx) error {
		return tx.PutTask(ctx, &domain.Task{ID: "tx", WorkspaceID: "w2", Seq: 1, Title: "x", Status: domain.TaskBacklog,
			CreatedBy: "u1", CreatedAt: n, UpdatedAt: n})
	}))

	f, err := s.SummaryFacts(ctx, "w1")
	must(t, err)
	var tasks []string
	for _, tk := range f.Tasks {
		tasks = append(tasks, tk.ID)
	}
	if !sameIDs(tasks, []string{"t1", "t2", "t3"}) {
		t.Fatalf("tasks = %v", tasks)
	}
	if len(f.ChecklistItems) != 1 || f.ChecklistItems[0].TaskID != "t1" {
		t.Fatalf("checklist = %+v", f.ChecklistItems)
	}
	if len(f.PullRequests) != 1 || f.PullRequests[0].ID != "pr1" {
		t.Fatalf("prs = %+v", f.PullRequests)
	}
	if len(f.ReviewDecisions) != 1 || f.ReviewDecisions[0].ID != "rd1" {
		t.Fatalf("reviews = %+v", f.ReviewDecisions)
	}
	if len(f.TaskThreads) != 2 || f.TaskThreads[0].ID != "th-task" || f.TaskThreads[1].ID != "th-task-org" {
		t.Fatalf("task threads = %+v", f.TaskThreads)
	}
	var msgs []string
	for _, m := range f.TaskMessages {
		msgs = append(msgs, m.ID)
	}
	sort.Strings(msgs)
	if !sameIDs(msgs, []string{"th-task-msg", "th-task-org-msg"}) || f.TaskMessages[0].Body != "hi" {
		t.Fatalf("task messages = %+v", f.TaskMessages)
	}
	if _, err := s.SummaryFacts(ctx, "nope"); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("unknown workspace: %v", err)
	}
}

func testSummariesSurviveApply(t *testing.T, s store.Store) {
	mkUser(t, s, "u1")
	mkSummaryWorkspaces(t, s, "w1")
	n := now()
	key := store.SummaryKey{Scope: domain.SummaryScopeAgent, SubjectID: "run1"}
	must(t, s.PutSummary(ctx, &domain.Summary{ID: "s1", WorkspaceID: "w1", Scope: key.Scope, SubjectID: key.SubjectID,
		Headline: "h", Status: domain.SummaryFresh}))
	must(t, s.ReplaceOpenAttention(ctx, "w1", []domain.AttentionItem{{ID: "a1", Kind: domain.AttentionAgentWaiting,
		Reason: "r", Source: domain.SummarySource{Type: domain.SourceAgentRun, ID: "run1"}, Severity: domain.SeverityHigh, CreatedAt: n}}, n))
	must(t, s.Apply(ctx, "w1", func(ctx context.Context, tx store.Tx) error {
		return tx.PutTask(ctx, &domain.Task{ID: "t1", WorkspaceID: "w1", Seq: 1, Title: "t", Status: domain.TaskBacklog,
			CreatedBy: "u1", CreatedAt: n, UpdatedAt: n})
	}))
	if got, err := s.GetSummary(ctx, "w1", key); err != nil || got.Headline != "h" {
		t.Fatalf("summary after apply = %+v, %v", got, err)
	}
	if open, err := s.ListOpenAttention(ctx, "w1"); err != nil || len(open) != 1 {
		t.Fatalf("attention after apply = %+v, %v", open, err)
	}
	must(t, s.PutSummary(ctx, &domain.Summary{ID: "s2", WorkspaceID: "w1", Scope: domain.SummaryScopeTeam, SubjectID: "w1",
		Headline: "t", Status: domain.SummaryFresh}))
}
