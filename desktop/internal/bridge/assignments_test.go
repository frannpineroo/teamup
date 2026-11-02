package bridge_test

import (
	"encoding/json"
	"fmt"
	"slices"
	"testing"
	"time"

	"github.com/frannpineroo/teamup/desktop/internal/auth"
	"github.com/frannpineroo/teamup/desktop/internal/fakeserver"
)

func assignOpJSON(seq int64, task, assignee, actor string) json.RawMessage {
	return json.RawMessage(fmt.Sprintf(`{"seq":%d,"op":"task.assign","entityId":%q,"actorId":%q,"at":"2026-11-02T12:00:00Z","payload":{"actorId":%q,"actorKind":"user"}}`, seq, task, actor, assignee))
}

func (r *recorder) saw(name string) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	return slices.Contains(r.events, name)
}

func eventuallyTrue(t *testing.T, what string, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if cond() {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for %s", what)
}

func TestAssignmentsFromTheWatcherReachTheFrontend(t *testing.T) {
	srv := fakeserver.New(t)
	srv.SetWorkspaces(map[string]any{"id": "ws-a", "orgId": "org", "name": "Oikos", "defaultBranch": "main", "role": "member"})
	kc := &auth.MemKeychain{}
	if err := kc.Set(srv.IssueRefreshToken()); err != nil {
		t.Fatal(err)
	}
	b, rec := newBridge(t, srv, kc)
	b.AssignmentInterval = time.Hour
	if _, err := b.Session(); err != nil {
		t.Fatal(err)
	}
	// The first pass records the head and alerts nothing.
	b.CheckAssignments()
	eventuallyTrue(t, "first pass", func() bool { return srv.OpsCalls() > 0 })
	srv.Push(assignOpJSON(1, "task-1", srv.UserID(), "someone"))
	b.CheckAssignments()
	eventuallyTrue(t, "assignment:new", func() bool { return rec.saw("assignment:new") })

	got, err := b.UnseenAssignments()
	if err != nil || len(got) != 1 {
		t.Fatalf("unseen = %+v, %v", got, err)
	}
	if got[0].WorkspaceID != "ws-a" || got[0].WorkspaceName != "Oikos" || got[0].TaskID != "task-1" || got[0].ActorID != "someone" {
		t.Fatalf("unseen = %+v", got[0])
	}
	if err := b.SeeAssignment("ws-a", "task-1"); err != nil {
		t.Fatal(err)
	}
	if got, _ := b.UnseenAssignments(); len(got) != 0 {
		t.Fatalf("after seeing it: %+v", got)
	}
}

func TestWatcherStopsOnSignOut(t *testing.T) {
	srv := fakeserver.New(t)
	srv.SetWorkspaces(map[string]any{"id": "ws-a", "orgId": "org", "name": "Oikos", "defaultBranch": "main", "role": "member"})
	kc := &auth.MemKeychain{}
	if err := kc.Set(srv.IssueRefreshToken()); err != nil {
		t.Fatal(err)
	}
	b, _ := newBridge(t, srv, kc)
	b.AssignmentInterval = time.Hour
	if _, err := b.Session(); err != nil {
		t.Fatal(err)
	}
	b.CheckAssignments()
	eventuallyTrue(t, "first pass", func() bool { return srv.OpsCalls() > 0 })
	if err := b.SignOut(); err != nil {
		t.Fatal(err)
	}
	calls := srv.OpsCalls()
	b.CheckAssignments()
	time.Sleep(100 * time.Millisecond)
	if srv.OpsCalls() != calls {
		t.Fatal("the watcher kept reading after sign-out")
	}
}

func TestNoWatcherWithoutAnInterval(t *testing.T) {
	srv := fakeserver.New(t)
	srv.SetWorkspaces(map[string]any{"id": "ws-a", "orgId": "org", "name": "Oikos", "defaultBranch": "main", "role": "member"})
	b, _ := signedInBridge(t, srv, &auth.MemKeychain{})
	b.CheckAssignments()
	time.Sleep(50 * time.Millisecond)
	if srv.OpsCalls() != 0 {
		t.Fatal("watcher ran with no interval")
	}
}

func TestOneWatcherForManySessions(t *testing.T) {
	srv := fakeserver.New(t)
	srv.SetWorkspaces(map[string]any{"id": "ws-a", "orgId": "org", "name": "Oikos", "defaultBranch": "main", "role": "member"})
	kc := &auth.MemKeychain{}
	if err := kc.Set(srv.IssueRefreshToken()); err != nil {
		t.Fatal(err)
	}
	b, _ := newBridge(t, srv, kc)
	b.AssignmentInterval = time.Hour
	for range 2 {
		if _, err := b.Session(); err != nil {
			t.Fatal(err)
		}
	}
	b.CheckAssignments()
	eventuallyTrue(t, "first pass", func() bool { return srv.OpsCalls() > 0 })
	time.Sleep(100 * time.Millisecond)
	if got := srv.OpsCalls(); got != 1 {
		t.Fatalf("ops calls = %d", got)
	}
}
