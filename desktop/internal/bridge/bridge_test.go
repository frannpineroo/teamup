package bridge_test

import (
	"encoding/json"
	"errors"
	"net/http"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/frannpineroo/teamup/desktop/internal/auth"
	"github.com/frannpineroo/teamup/desktop/internal/bridge"
	"github.com/frannpineroo/teamup/desktop/internal/fakeserver"
	"github.com/frannpineroo/teamup/desktop/internal/localstore"
	"github.com/frannpineroo/teamup/desktop/internal/syncsvc"
)

type recorder struct {
	mu     sync.Mutex
	events []string
	status []syncsvc.Status
}

func (r *recorder) Emit(name string, data any) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.events = append(r.events, name)
	if s, ok := data.(syncsvc.Status); ok {
		r.status = append(r.status, s)
	}
}

func (r *recorder) statuses() []syncsvc.Status {
	r.mu.Lock()
	defer r.mu.Unlock()
	return append([]syncsvc.Status(nil), r.status...)
}

func (r *recorder) waitStatus(t *testing.T, want string) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		for _, s := range r.statuses() {
			if s.Status == want {
				return
			}
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatalf("no %q status in %v", want, r.statuses())
}

func newBridge(t *testing.T, srv *fakeserver.Server, kc auth.Keychain) (*bridge.Bridge, *recorder) {
	t.Helper()
	st, err := localstore.OpenSQLite(filepath.Join(t.TempDir(), "teamup.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	a := &auth.Client{BaseURL: srv.URL, HTTP: &http.Client{Timeout: 5 * time.Second}, Keychain: kc,
		DeviceID: "dev-test", DeviceName: "test"}
	rec := &recorder{}
	b := bridge.New(a, st, srv.URL, rec)
	t.Cleanup(func() { _ = b.SignOut() })
	return b, rec
}

// signedInBridge stores a refresh token and opens a session once, so /me is cached.
func signedInBridge(t *testing.T, srv *fakeserver.Server, kc auth.Keychain) (*bridge.Bridge, *recorder) {
	t.Helper()
	if err := kc.Set(srv.IssueRefreshToken()); err != nil {
		t.Fatal(err)
	}
	b, rec := newBridge(t, srv, kc)
	if got, err := b.Session(); err != nil || string(got) == "null" {
		t.Fatalf("session = %s, %v", got, err)
	}
	return b, rec
}

func assertCode(t *testing.T, err error, code string) {
	t.Helper()
	var e *bridge.Error
	if !errors.As(err, &e) || e.Code != code {
		t.Fatalf("error = %v, want code %q", err, code)
	}
}

func TestMethodSetMatchesBridgeApi(t *testing.T) {
	want := []string{"AcceptInvitation", "AgentCLIs", "CloneTo", "CloneWorkspace", "CloseWorkspace", "CreateAgent",
		"CreateInvitation", "CreateWorkspace", "DeleteWorkspace",
		"GitAllBranches", "GitBranches", "GitCheckout", "GitCommit", "GitCompare", "GitCreateBranch", "GitDefaultBase", "GitDiff", "GitFetch",
		"GitFile", "GitHead", "GitIsMerged", "GitPull", "GitPush", "GitRecentBranches", "GitSchema", "GitStatus", "GitSync", "GitTree",
		"InspectFolder", "LinkWorkspace", "ListAgents", "ListInvitations", "ListMembers", "ListWorkspaceMembers",
		"Mutate", "OpenWorkspace", "PickWorkspaceFolder", "PublishPresence", "RecentWorkspaces", "RemoveMember", "Resume", "RevokeInvitation",
		"Session", "SignIn", "SignOut", "Snapshot",
		"TerminalClose", "TerminalList", "TerminalOpen", "TerminalResize", "TerminalSupported", "TerminalWrite",
		"Typing", "UpdateMember", "UpdateWorkspace", "WorkspaceFolder"}
	var got []string
	ty := reflect.TypeOf(&bridge.Bridge{})
	for i := 0; i < ty.NumMethod(); i++ {
		got = append(got, ty.Method(i).Name)
	}
	if !slices.Equal(got, want) {
		t.Fatalf("methods = %v", got)
	}
}

func TestSessionNullWhenSignedOut(t *testing.T) {
	b, _ := newBridge(t, fakeserver.New(t), &auth.MemKeychain{})
	got, err := b.Session()
	if err != nil || string(got) != "null" {
		t.Fatalf("session = %s, %v", got, err)
	}
}

func TestSessionOfflineUsesCachedMe(t *testing.T) {
	srv := fakeserver.New(t)
	kc := &auth.MemKeychain{}
	b, _ := signedInBridge(t, srv, kc)
	srv.Close() // server down, refresh token still in the keychain
	got, err := b.Session()
	if err != nil || !strings.Contains(string(got), `"workspaces"`) {
		t.Fatalf("offline session = %s, %v", got, err)
	}
}

func TestSessionOfflineWithoutCacheFails(t *testing.T) {
	srv := fakeserver.New(t)
	kc := &auth.MemKeychain{}
	if err := kc.Set(srv.IssueRefreshToken()); err != nil {
		t.Fatal(err)
	}
	b, _ := newBridge(t, srv, kc)
	srv.Close()
	if _, err := b.Session(); err == nil {
		t.Fatal("offline session without a cached /me succeeded")
	}
}

func TestErrorsCarryApiCodes(t *testing.T) {
	b, _ := signedInBridge(t, fakeserver.New(t), &auth.MemKeychain{})
	_, err := b.GitTree("")
	assertCode(t, err, "not_linked")
	err = b.Mutate("ws", "not json")
	assertCode(t, err, "bad_request")
	err = b.PublishPresence("ws", "[1,2]")
	assertCode(t, err, "bad_request")

	var e *bridge.Error
	errors.As(b.Mutate("ws", "not json"), &e)
	out, _ := json.Marshal(e)
	if !strings.Contains(string(out), `"code":"bad_request"`) {
		t.Fatalf("marshal = %s", out)
	}
}

func TestSnapshotAndMutateReachTheServer(t *testing.T) {
	srv := fakeserver.New(t)
	b, rec := signedInBridge(t, srv, &auth.MemKeychain{})
	if got, err := b.Snapshot("ws"); err != nil || !strings.Contains(string(got), `"seq"`) {
		t.Fatalf("snapshot = %s, %v", got, err)
	}
	if err := b.Resume("ws", 0); err != nil {
		t.Fatal(err)
	}
	rec.waitStatus(t, "live")
	if err := b.Mutate("ws", `[{"id":"op-bridge","op":"task.create","entityId":"t1","payload":{"title":"x"}}]`); err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) && !slices.Contains(srv.AcceptedIDs(), "op-bridge") {
		time.Sleep(5 * time.Millisecond)
	}
	if !slices.Contains(srv.AcceptedIDs(), "op-bridge") {
		t.Fatalf("accepted = %v", srv.AcceptedIDs())
	}
}

func TestSignOutStopsWorkspaces(t *testing.T) {
	srv := fakeserver.New(t)
	kc := &auth.MemKeychain{}
	b, rec := signedInBridge(t, srv, kc)
	if err := b.Resume("ws", 0); err != nil {
		t.Fatal(err)
	}
	rec.waitStatus(t, "live")
	if err := b.SignOut(); err != nil {
		t.Fatal(err)
	}
	before := len(rec.statuses())
	time.Sleep(100 * time.Millisecond)
	for _, s := range rec.statuses()[before:] {
		if s.Status == "connecting" {
			t.Fatal("a workspace reconnected after sign-out")
		}
	}
	if len(srv.LoggedOut()) != 1 {
		t.Fatalf("logout calls = %v", srv.LoggedOut())
	}
	if got, err := b.Session(); err != nil || string(got) != "null" {
		t.Fatalf("session after sign-out = %s, %v", got, err)
	}
}

func TestAnotherUserDoesNotGetLocalData(t *testing.T) {
	srv := fakeserver.New(t)
	b, rec := signedInBridge(t, srv, &auth.MemKeychain{})
	if _, err := b.Snapshot("ws"); err != nil {
		t.Fatal(err)
	}
	// Queued but never drained: no Resume yet.
	if err := b.Mutate("ws", `[{"id":"op-first-user","op":"task.create","entityId":"t1","payload":{"title":"x"}}]`); err != nil {
		t.Fatal(err)
	}

	srv.SetUserID("user-2")
	if got, err := b.Session(); err != nil || !strings.Contains(string(got), `"user-2"`) {
		t.Fatalf("session = %s, %v", got, err)
	}
	calls := srv.SnapshotCalls()
	if _, err := b.Snapshot("ws"); err != nil {
		t.Fatal(err)
	}
	if srv.SnapshotCalls() != calls+1 {
		t.Fatal("the previous user's local snapshot was served to another user")
	}
	if err := b.Resume("ws", 0); err != nil {
		t.Fatal(err)
	}
	rec.waitStatus(t, "live")
	time.Sleep(100 * time.Millisecond)
	if slices.Contains(srv.AcceptedIDs(), "op-first-user") {
		t.Fatal("the previous user's outbox was sent with another user's session")
	}
}

func TestOrgCallsReachTheServer(t *testing.T) {
	srv := fakeserver.New(t)
	b, _ := signedInBridge(t, srv, &auth.MemKeychain{})
	if _, err := b.ListMembers("org-1"); err != nil {
		t.Fatal(err)
	}
	if _, err := b.ListAgents("org-1"); err != nil {
		t.Fatal(err)
	}
	if _, err := b.CreateAgent("org-1", `{"name":"Rev","initials":"R","provider":"Claude","model":"Opus"}`); err != nil {
		t.Fatal(err)
	}
	want := []string{
		`GET /v1/orgs/org-1/members `,
		`GET /v1/orgs/org-1/agents `,
		`POST /v1/orgs/org-1/agents {"initials":"R","model":"Opus","name":"Rev","provider":"Claude"}`,
	}
	if got := srv.OrgCalls(); !slices.Equal(got, want) {
		t.Fatalf("calls = %q", got)
	}
}

func TestCreateAgentRefreshesOpenWorkspaces(t *testing.T) {
	srv := fakeserver.New(t)
	b, rec := signedInBridge(t, srv, &auth.MemKeychain{})
	if _, err := b.Snapshot("ws"); err != nil {
		t.Fatal(err)
	}
	before := srv.SnapshotCalls()
	if _, err := b.CreateAgent("org-1", `{"name":"Rev","initials":"R","provider":"Claude","model":"Opus"}`); err != nil {
		t.Fatal(err)
	}
	if srv.SnapshotCalls() != before+1 {
		t.Fatalf("snapshot calls = %d, want %d", srv.SnapshotCalls(), before+1)
	}
	if !slices.ContainsFunc(rec.statuses(), func(s syncsvc.Status) bool { return s.Resync }) {
		t.Fatalf("no resync status: %v", rec.statuses())
	}
}

func TestCreateAgentRejectsNonObjectInput(t *testing.T) {
	b, _ := signedInBridge(t, fakeserver.New(t), &auth.MemKeychain{})
	_, err := b.CreateAgent("org-1", `[]`)
	assertCode(t, err, "bad_request")
}
