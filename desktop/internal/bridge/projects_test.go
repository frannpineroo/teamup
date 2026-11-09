package bridge_test

import (
	"errors"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"github.com/frannpineroo/teamup/desktop/internal/auth"
	"github.com/frannpineroo/teamup/desktop/internal/bridge"
	"github.com/frannpineroo/teamup/desktop/internal/fakeserver"
	"github.com/frannpineroo/teamup/desktop/internal/syncsvc"
)

func gitRepo(t *testing.T, origin string) string {
	t.Helper()
	dir := t.TempDir()
	run := func(args ...string) {
		if out, err := exec.Command("git", append([]string{"-C", dir}, args...)...).CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v %s", args, err, out)
		}
	}
	run("init", "-q")
	if origin != "" {
		run("remote", "add", "origin", origin)
	}
	if err := os.MkdirAll(filepath.Join(dir, "sub"), 0o755); err != nil {
		t.Fatal(err)
	}
	root, _ := filepath.EvalSymlinks(dir)
	return root
}

func TestInspectFolderMatchesProjectsByRemote(t *testing.T) {
	srv := fakeserver.New(t)
	srv.SetWorkspaces(
		map[string]any{"id": "ws-a", "orgId": "org", "name": "A", "repoUrl": "https://github.com/Team/App", "defaultBranch": "main", "role": "owner"},
		map[string]any{"id": "ws-b", "orgId": "org", "name": "B", "repoUrl": "git@github.com:team/app.git", "defaultBranch": "main", "role": "member"},
		map[string]any{"id": "ws-c", "orgId": "org", "name": "C", "repoUrl": nil, "defaultBranch": "main", "role": "member"},
	)
	b, _ := signedInBridge(t, srv, &auth.MemKeychain{})

	root := gitRepo(t, "ssh://git@github.com/team/app.git")
	info, err := b.InspectFolder(filepath.Join(root, "sub"))
	if err != nil {
		t.Fatal(err)
	}
	if info.Root != root || info.RemoteURL != "ssh://git@github.com/team/app.git" || !slices.Equal(info.Matches, []string{"ws-a", "ws-b"}) {
		t.Fatalf("info = %+v", info)
	}
	none, err := b.InspectFolder(gitRepo(t, ""))
	if err != nil || none.RemoteURL != "" || len(none.Matches) != 0 || none.Matches == nil {
		t.Fatalf("no origin = %+v, %v", none, err)
	}
	if _, err := b.InspectFolder(t.TempDir()); errCode(err) != "not_a_repo" {
		t.Fatalf("plain folder: %v", err)
	}
}

func TestLinkWorkspaceRecentAndClose(t *testing.T) {
	srv := fakeserver.New(t)
	b, _ := signedInBridge(t, srv, &auth.MemKeychain{})
	// Clone roots come back with symlinks resolved (/var -> /private/var on macOS).
	home, _ := filepath.EvalSymlinks(t.TempDir())
	b.HomeDir = home
	repo := gitRepo(t, "https://example.test/repo")
	// Not the active workspace: linking still works.
	f, err := b.LinkWorkspace("ws-other", repo)
	if err != nil || f.Path != repo || f.State != "linked" {
		t.Fatalf("link = %+v, %v", f, err)
	}
	gone := filepath.Join(home, "code", "gone")
	if err := os.MkdirAll(gone, 0o755); err != nil {
		t.Fatal(err)
	}
	goneRepo := filepath.Join(gone)
	if out, err := exec.Command("git", "init", "-q", goneRepo).CombinedOutput(); err != nil {
		t.Fatalf("%v %s", err, out)
	}
	if _, err := b.LinkWorkspace("ws", goneRepo); err != nil {
		t.Fatal(err)
	}
	if err := os.RemoveAll(gone); err != nil {
		t.Fatal(err)
	}
	recent, err := b.RecentWorkspaces()
	if err != nil {
		t.Fatal(err)
	}
	if len(recent) != 2 || recent[0].WorkspaceID != "ws" || !recent[0].Missing || recent[1].Missing ||
		recent[0].DisplayPath != filepath.Join("~", "code", "gone") || recent[0].LastOpenedAt == nil {
		t.Fatalf("recent = %+v", recent)
	}

	if _, err := b.Snapshot("ws"); err != nil {
		t.Fatal(err)
	}
	if err := b.CloseWorkspace("ws"); err != nil {
		t.Fatal(err)
	}
	if _, err := b.GitStatus(); errCode(err) != "not_linked" {
		t.Fatalf("git after close: %v", err)
	}
}

func TestProjectCallsHitTheServer(t *testing.T) {
	srv := fakeserver.New(t)
	b, _ := signedInBridge(t, srv, &auth.MemKeychain{})
	if _, err := b.CreateWorkspace(`{"name":"Shop"}`); err != nil {
		t.Fatal(err)
	}
	if _, err := b.UpdateWorkspace("ws", `{"name":"Renamed"}`); err != nil {
		t.Fatal(err)
	}
	if _, err := b.ListWorkspaceMembers("ws"); err != nil {
		t.Fatal(err)
	}
	if _, err := b.CreateInvitation("ws", "bob@example.com", "member"); err != nil {
		t.Fatal(err)
	}
	if _, err := b.ListInvitations("ws"); err != nil {
		t.Fatal(err)
	}
	if err := b.RevokeInvitation("ws", "inv-1"); err != nil {
		t.Fatal(err)
	}
	if _, err := b.AcceptInvitation("tok"); err != nil {
		t.Fatal(err)
	}
	if _, err := b.CreateWorkspace(`not json`); errCode(err) != "bad_request" {
		t.Fatalf("bad input: %v", err)
	}
	want := []string{
		`POST /v1/workspaces {"name":"Shop"}`,
		`PATCH /v1/workspaces/ws {"name":"Renamed"}`,
		`GET /v1/workspaces/ws/members `,
		`POST /v1/workspaces/ws/invitations {"email":"bob@example.com","role":"member"}`,
		`GET /v1/workspaces/ws/invitations `,
		`DELETE /v1/workspaces/ws/invitations/inv-1 `,
		`POST /v1/invitations/accept {"token":"tok"}`,
	}
	if got := srv.OrgCalls(); !slices.Equal(got, want) {
		t.Fatalf("calls = %q", got)
	}
}

func errCode(err error) string {
	var e *bridge.Error
	if errors.As(err, &e) {
		return e.Code
	}
	return ""
}

// A rename lives in the snapshot's workspace: the open project must refetch it.
func TestUpdateWorkspaceRefreshesOpenWorkspaces(t *testing.T) {
	srv := fakeserver.New(t)
	b, rec := signedInBridge(t, srv, &auth.MemKeychain{})
	if _, err := b.Snapshot("ws"); err != nil {
		t.Fatal(err)
	}
	before := srv.SnapshotCalls()
	if _, err := b.UpdateWorkspace("ws", `{"name":"Renamed"}`); err != nil {
		t.Fatal(err)
	}
	if srv.SnapshotCalls() != before+1 {
		t.Fatalf("snapshot calls = %d, want %d", srv.SnapshotCalls(), before+1)
	}
	if !slices.ContainsFunc(rec.statuses(), func(s syncsvc.Status) bool { return s.Resync }) {
		t.Fatalf("no resync status: %v", rec.statuses())
	}
}

func TestMemberAndDeleteCallsHitTheServer(t *testing.T) {
	srv := fakeserver.New(t)
	b, _ := signedInBridge(t, srv, &auth.MemKeychain{})
	if _, err := b.UpdateMember("ws", "u2", "admin"); err != nil {
		t.Fatal(err)
	}
	if err := b.RemoveMember("ws", "u2"); err != nil {
		t.Fatal(err)
	}
	if err := b.DeleteWorkspace("ws"); err != nil {
		t.Fatal(err)
	}
	want := []string{
		`PATCH /v1/workspaces/ws/members/u2 {"role":"admin"}`,
		`DELETE /v1/workspaces/ws/members/u2 `,
		`DELETE /v1/workspaces/ws `,
	}
	if got := srv.OrgCalls(); !slices.Equal(got, want) {
		t.Fatalf("calls = %q", got)
	}
}

func TestLeavingStopsSyncingThatProject(t *testing.T) {
	srv := fakeserver.New(t)
	b, _ := signedInBridge(t, srv, &auth.MemKeychain{})
	if _, err := b.Snapshot("ws"); err != nil {
		t.Fatal(err)
	}
	if err := b.RemoveMember("ws", srv.UserID()); err != nil {
		t.Fatal(err)
	}
	if _, err := b.GitStatus(); errCode(err) != "not_linked" {
		t.Fatalf("git after leaving: %v", err)
	}
}

// A refused leave (the last owner gets 409) must leave the open project syncing.
func TestRefusedLeaveKeepsSyncing(t *testing.T) {
	srv := fakeserver.New(t)
	b, rec := signedInBridge(t, srv, &auth.MemKeychain{})
	if _, err := b.Snapshot("ws"); err != nil {
		t.Fatal(err)
	}
	if err := b.Resume("ws", 0); err != nil {
		t.Fatal(err)
	}
	rec.waitStatus(t, "live")
	srv.FailOrgNext(http.StatusConflict, http.StatusConflict)
	if err := b.RemoveMember("ws", srv.UserID()); errCode(err) != "conflict" {
		t.Fatalf("leave: %v", err)
	}
	if err := b.DeleteWorkspace("ws"); errCode(err) != "conflict" {
		t.Fatalf("delete: %v", err)
	}
	if err := b.Mutate("ws", `[{"id":"op-after","op":"task.create","entityId":"t1","payload":{"title":"x"}}]`); err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) && !slices.Contains(srv.AcceptedIDs(), "op-after") {
		time.Sleep(5 * time.Millisecond)
	}
	if !slices.Contains(srv.AcceptedIDs(), "op-after") {
		t.Fatalf("sync did not resume: accepted = %v", srv.AcceptedIDs())
	}
}

func TestMyInvitationCallsHitTheServer(t *testing.T) {
	srv := fakeserver.New(t)
	b, _ := signedInBridge(t, srv, &auth.MemKeychain{})
	if _, err := b.ListMyInvitations(); err != nil {
		t.Fatal(err)
	}
	if _, err := b.AcceptInvitationByID("inv-1"); err != nil {
		t.Fatal(err)
	}
	if err := b.DeclineInvitation("inv-1"); err != nil {
		t.Fatal(err)
	}
	want := []string{
		`GET /v1/invitations/mine `,
		`POST /v1/invitations/inv-1/accept `,
		`POST /v1/invitations/inv-1/decline `,
	}
	if got := srv.OrgCalls(); !slices.Equal(got, want) {
		t.Fatalf("calls = %q", got)
	}
}

func TestCloseWorkspaceClosesThatOne(t *testing.T) {
	b := gitBridge(t)
	root := gitRepo(t, "")
	if _, err := b.OpenWorkspace(root); err != nil {
		t.Fatal(err)
	}
	if _, err := b.Snapshot("other"); err != nil {
		t.Fatal(err)
	}
	if _, err := b.Snapshot("ws"); err != nil {
		t.Fatal(err)
	}
	if err := b.CloseWorkspace("other"); err != nil {
		t.Fatal(err)
	}
	f, err := b.WorkspaceFolder()
	if err != nil || f.Path != root {
		t.Fatalf("active = %+v, %v", f, err)
	}
}
