package bridge_test

import (
	"context"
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
	"github.com/frannpineroo/teamup/desktop/internal/notify"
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
	b, rec, _ := newBridgeAuth(t, srv, kc)
	return b, rec
}

// newBridgeAuth is newBridge that also hands back the auth client, to set OpenBrowser.
func newBridgeAuth(t *testing.T, srv *fakeserver.Server, kc auth.Keychain) (*bridge.Bridge, *recorder, *auth.Client) {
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
	return b, rec, a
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
	want := []string{"AcceptInvitation", "AcceptInvitationByID", "AgentCLIs", "AgentRunTarget", "AgentSessionModified", "AgentSessions", "AuthMethods", "CancelSignIn", "CheckAssignments",
		"CloneTo", "CloneWorkspace", "CloseWorkspace", "CreateAgent",
		"CreateInvitation", "CreateWorkspace", "DeclineInvitation", "DeleteWorkspace", "EditorList", "EditorOpen", "EmailSend", "EmailVerify",
		"GitAllBranches", "GitBranches", "GitCheckout", "GitCommit", "GitCompare", "GitCreateBranch", "GitDefaultBase", "GitDiff", "GitFetch",
		"GitFile", "GitHead", "GitIsMerged", "GitListFiles", "GitPull", "GitPush", "GitRecentBranches", "GitSchema", "GitStatus", "GitSync", "GitTree",
		"InspectFolder", "LinkWorkspace", "ListAgents", "ListInvitations", "ListMembers", "ListMyInvitations", "ListWorkspaceMembers",
		"Mutate", "Notify", "OpenWorkspace", "PickWorkspaceFolder", "PublishPresence", "RecentWorkspaces", "RemoveMember", "Resume", "RevokeInvitation",
		"SeeAssignment", "Session", "SignIn", "SignOut", "SignedOutReason", "Snapshot", "Summaries",
		"TerminalClose", "TerminalList", "TerminalOpen", "TerminalResize", "TerminalResume", "TerminalSupported", "TerminalWrite",
		"Typing", "UnseenAssignments", "UpdateMember", "UpdateWorkspace", "WorkspaceFolder", "WorkspaceForDir",
		"WorktreeChanges", "WorktreeCreate", "WorktreeLink", "WorktreeList", "WorktreeRemove", "WorktreeRename", "WorktreeSelect"}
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

type fakeSender struct {
	calls []string
	got   notify.Target
}

func (f *fakeSender) Send(title, body string, target notify.Target) error {
	f.calls = append(f.calls, title+"|"+body)
	f.got = target
	return nil
}

func TestNotifyPassesThroughToTheSender(t *testing.T) {
	b, _ := signedInBridge(t, fakeserver.New(t), &auth.MemKeychain{})
	if err := b.Notify("t", "b", `{"kind":"terminal"}`); err != nil {
		t.Fatalf("without a notifier: %v", err)
	}
	sender := &fakeSender{}
	b.Notifier = sender
	if err := b.Notify("t", "b", `{"kind":"task","workspaceId":"w","taskId":"x"}`); err != nil {
		t.Fatal(err)
	}
	if len(sender.calls) != 1 || sender.calls[0] != "t|b" {
		t.Fatalf("calls = %v", sender.calls)
	}
	if sender.got != (notify.Target{Kind: "task", WorkspaceID: "w", TaskID: "x"}) {
		t.Fatalf("target = %+v", sender.got)
	}
	assertCode(t, b.Notify("t", "b", "not json"), "bad_request")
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

func (r *recorder) waitEvent(t *testing.T, name string) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		r.mu.Lock()
		found := slices.Contains(r.events, name)
		r.mu.Unlock()
		if found {
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatalf("no %q event", name)
}

func signedOutReason(t *testing.T, b *bridge.Bridge) string {
	t.Helper()
	got, err := b.SignedOutReason()
	if err != nil {
		t.Fatal(err)
	}
	return string(got)
}

func TestEmailVerifyRemembers(t *testing.T) {
	srv := fakeserver.New(t)
	st, err := localstore.OpenSQLite(filepath.Join(t.TempDir(), "teamup.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	a := &auth.Client{BaseURL: srv.URL, HTTP: &http.Client{Timeout: 5 * time.Second}, Keychain: &auth.MemKeychain{},
		DeviceID: "dev-test", DeviceName: "test"}
	b := bridge.New(a, st, srv.URL, &recorder{})

	me, err := b.EmailVerify("user@example.com", fakeserver.EmailCode, "")
	if err != nil || !strings.Contains(string(me), `"workspaces"`) {
		t.Fatalf("verify = %s, %v", me, err)
	}
	if cached, found, err := st.Me(context.Background()); err != nil || !found || string(cached) != string(me) {
		t.Fatalf("cached me = %s, %v, %v", cached, found, err)
	}
	email, reason, found, err := st.LastSignIn(context.Background())
	if err != nil || !found || reason != "active" || email != srv.UserID()+"@example.test" {
		t.Fatalf("last sign-in = %q %q %v %v", email, reason, found, err)
	}

	srv.SetNameRequired(true)
	_, err = b.EmailVerify("new@example.com", fakeserver.EmailCode, "")
	assertCode(t, err, "name_required")
	_, err = b.EmailVerify("new@example.com", "WXYZ-WXYZ", "Some Name")
	assertCode(t, err, "invalid_code")
}

// browse plays the system browser for the fake server's start URL.
func browse(t *testing.T, startURL string) {
	browser := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	resp, err := browser.Get(startURL)
	if err != nil {
		t.Errorf("start: %v", err)
		return
	}
	resp.Body.Close()
	cb, err := http.Get(resp.Header.Get("Location"))
	if err != nil {
		t.Errorf("loopback: %v", err)
		return
	}
	cb.Body.Close()
}

func TestCancelSignIn(t *testing.T) {
	srv := fakeserver.New(t)
	b, _, a := newBridgeAuth(t, srv, &auth.MemKeychain{})
	opened := make(chan struct{}, 1)
	a.OpenBrowser = func(string) error { opened <- struct{}{}; return nil }

	done := make(chan error, 1)
	go func() {
		_, err := b.SignIn("github")
		done <- err
	}()
	<-opened
	start := time.Now()
	if err := b.CancelSignIn(); err != nil {
		t.Fatal(err)
	}
	select {
	case err := <-done:
		assertCode(t, err, "cancelled")
		if time.Since(start) > time.Second {
			t.Fatalf("cancel took %s", time.Since(start))
		}
	case <-time.After(time.Second):
		t.Fatal("SignIn did not end after CancelSignIn")
	}

	// Nothing in flight: a no-op. A new SignIn is not cancelled by the old attempt.
	if err := b.CancelSignIn(); err != nil {
		t.Fatal(err)
	}
	a.OpenBrowser = func(u string) error { go browse(t, u); return nil }
	if me, err := b.SignIn("github"); err != nil || !strings.Contains(string(me), `"workspaces"`) {
		t.Fatalf("second sign-in = %s, %v", me, err)
	}
}

func TestSessionRejectedMarksExpired(t *testing.T) {
	srv := fakeserver.New(t)
	b, _ := signedInBridge(t, srv, &auth.MemKeychain{})
	srv.RejectRefresh(true)
	srv.ExpireAccessTokens()
	if got, err := b.Session(); err != nil || string(got) != "null" {
		t.Fatalf("session = %s, %v", got, err)
	}
	want := `{"email":"` + srv.UserID() + `@example.test","reason":"expired"}`
	if got := signedOutReason(t, b); got != want {
		t.Fatalf("reason = %s, want %s", got, want)
	}
}

func TestSignOutClearsReason(t *testing.T) {
	srv := fakeserver.New(t)
	b, _ := signedInBridge(t, srv, &auth.MemKeychain{})
	if got := signedOutReason(t, b); got != `{"reason":"none","email":null}` {
		t.Fatalf("reason while signed in = %s", got)
	}
	if err := b.SignOut(); err != nil {
		t.Fatal(err)
	}
	if got := signedOutReason(t, b); got != `{"reason":"none","email":null}` {
		t.Fatalf("reason after sign-out = %s", got)
	}
}

func TestSyncSignedOutEmitsAuthExpired(t *testing.T) {
	srv := fakeserver.New(t)
	b, rec := signedInBridge(t, srv, &auth.MemKeychain{})
	for _, id := range []string{"ws", "ws2"} {
		if _, err := b.Snapshot(id); err != nil {
			t.Fatal(err)
		}
		if err := b.Resume(id, 0); err != nil {
			t.Fatal(err)
		}
	}
	rec.waitStatus(t, "live")
	srv.RejectRefresh(true)
	srv.ExpireAccessTokens()
	srv.DropStreams()
	rec.waitEvent(t, "auth:expired")
	if got := signedOutReason(t, b); !strings.Contains(got, `"reason":"expired"`) {
		t.Fatalf("reason = %s", got)
	}
	// Not deadlocked: the bridge still answers.
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	done := make(chan struct{})
	go func() { _ = b.CancelSignIn(); close(done) }()
	select {
	case <-done:
	case <-ctx.Done():
		t.Fatal("bridge blocked after auth:expired")
	}
}

func TestSnapshotAgainKeepsSyncRunning(t *testing.T) {
	b, _ := signedInBridge(t, fakeserver.New(t), &auth.MemKeychain{})
	for _, id := range []string{"A", "B", "A"} {
		if _, err := b.Snapshot(id); err != nil {
			t.Fatal(err)
		}
	}
	if got := reflect.ValueOf(b).Elem().FieldByName("workspaces").Len(); got != 2 {
		t.Fatalf("workspace count = %d", got)
	}
	if err := b.CloseWorkspace("B"); err != nil {
		t.Fatal(err)
	}
	if got := reflect.ValueOf(b).Elem().FieldByName("workspaces").Len(); got != 1 {
		t.Fatalf("workspace count = %d", got)
	}
}
