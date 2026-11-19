package localstore_test

import (
	"context"
	"database/sql"
	"encoding/json"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/frannpineroo/teamup/desktop/internal/localstore"
)

var ctx = context.Background()

func TestDeviceIsStable(t *testing.T) {
	path := filepath.Join(t.TempDir(), "teamup.db")
	s := open(t, path)
	a, err := s.Device(ctx)
	if err != nil || a.ID == "" || a.Name == "" {
		t.Fatalf("device = %+v, %v", a, err)
	}
	must(t, s.Close())
	b, err := open(t, path).Device(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if b != a {
		t.Fatalf("device changed across reopen: %+v -> %+v", a, b)
	}
}

func TestSnapshotAndOps(t *testing.T) {
	s := open(t, tempDB(t))
	if _, ok, _ := s.Snapshot(ctx, "ws"); ok {
		t.Fatal("empty store has a snapshot")
	}
	must(t, s.ReplaceSnapshot(ctx, "ws", localstore.Snapshot{Seq: 10, Body: json.RawMessage(`{"seq":10}`)}))
	must(t, s.AppendOps(ctx, "ws", []localstore.Op{{Seq: 11, Body: raw(`{"seq":11}`)}, {Seq: 12, Body: raw(`{"seq":12}`)}}))
	must(t, s.AppendOps(ctx, "ws", []localstore.Op{{Seq: 12, Body: raw(`{"seq":12}`)}})) // duplicate ignored
	if h, _ := s.Head(ctx, "ws"); h != 12 {
		t.Fatalf("head = %d", h)
	}
	ops, _ := s.OpsSince(ctx, "ws", 11)
	if len(ops) != 1 || ops[0].Seq != 12 {
		t.Fatalf("since 11 = %+v", ops)
	}
	must(t, s.ReplaceSnapshot(ctx, "ws", localstore.Snapshot{Seq: 11, Body: raw(`{"seq":11}`)}))
	if n, _ := s.OpCount(ctx, "ws"); n != 1 {
		t.Fatalf("ops after compaction = %d, want 1 (seq 12)", n)
	}
	if h, _ := s.Head(ctx, "other"); h != 0 {
		t.Fatal("workspaces are not isolated")
	}
}

func TestOutboxOrderAndDequeue(t *testing.T) {
	s := open(t, tempDB(t))
	must(t, s.Enqueue(ctx, "ws", []localstore.OutboxOp{{ID: "a", Body: raw(`{"id":"a"}`)}, {ID: "b", Body: raw(`{"id":"b"}`)}}))
	must(t, s.Enqueue(ctx, "ws", []localstore.OutboxOp{{ID: "c", Body: raw(`{"id":"c"}`)}, {ID: "a", Body: raw(`{"id":"a"}`)}}))
	got, _ := s.Outbox(ctx, "ws", 0)
	if ids(got) != "a,b,c" {
		t.Fatalf("outbox = %s", ids(got))
	}
	first, _ := s.Outbox(ctx, "ws", 2)
	if ids(first) != "a,b" {
		t.Fatalf("limit 2 = %s", ids(first))
	}
	must(t, s.Dequeue(ctx, "ws", []string{"a", "c"}))
	rest, _ := s.Outbox(ctx, "ws", 0)
	if ids(rest) != "b" {
		t.Fatalf("after dequeue = %s", ids(rest))
	}
}

func open(t *testing.T, path string) *localstore.SQLite {
	t.Helper()
	s, err := localstore.OpenSQLite(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	return s
}

func tempDB(t *testing.T) string {
	t.Helper()
	return filepath.Join(t.TempDir(), "teamup.db")
}

func raw(body string) json.RawMessage {
	return json.RawMessage(body)
}

func must(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func ids(ops []localstore.OutboxOp) string {
	ids := make([]string, len(ops))
	for i, op := range ops {
		ids[i] = op.ID
	}
	return strings.Join(ids, ",")
}

func TestMeCacheRoundTrip(t *testing.T) {
	path := tempDB(t)
	s := open(t, path)
	if _, ok, err := s.Me(ctx); ok || err != nil {
		t.Fatalf("empty me = %v, %v", ok, err)
	}
	must(t, s.SaveMe(ctx, raw(`{"user":{"id":"a"}}`)))
	must(t, s.SaveMe(ctx, raw(`{"user":{"id":"b"}}`)))
	must(t, s.Close())

	s = open(t, path)
	got, ok, err := s.Me(ctx)
	if err != nil || !ok || string(got) != `{"user":{"id":"b"}}` {
		t.Fatalf("me after reopen = %s, %v, %v", got, ok, err)
	}
	must(t, s.ClearMe(ctx))
	if _, ok, _ := s.Me(ctx); ok {
		t.Fatal("me survived ClearMe")
	}
}

func TestClaimOwnerWipesAnotherUsersData(t *testing.T) {
	s := open(t, tempDB(t))
	if reset, err := s.ClaimOwner(ctx, "a"); reset || err != nil {
		t.Fatalf("first claim = %v, %v", reset, err)
	}
	must(t, s.ReplaceSnapshot(ctx, "ws", localstore.Snapshot{Seq: 1, Body: raw(`{"seq":1}`)}))
	must(t, s.AppendOps(ctx, "ws", []localstore.Op{{Seq: 2, Body: raw(`{"seq":2}`)}}))
	must(t, s.Enqueue(ctx, "ws", []localstore.OutboxOp{{ID: "op-a", Body: raw(`{"id":"op-a"}`)}}))
	must(t, s.SaveSummaries(ctx, "ws", raw(`{"enabled":true}`)))

	if reset, err := s.ClaimOwner(ctx, "a"); reset || err != nil {
		t.Fatalf("same user claim = %v, %v", reset, err)
	}
	if head, _ := s.Head(ctx, "ws"); head != 2 {
		t.Fatalf("same user lost data: head = %d", head)
	}

	if reset, err := s.ClaimOwner(ctx, "b"); !reset || err != nil {
		t.Fatalf("other user claim = %v, %v", reset, err)
	}
	if _, ok, _ := s.Snapshot(ctx, "ws"); ok {
		t.Fatal("snapshot survived an owner change")
	}
	if head, _ := s.Head(ctx, "ws"); head != 0 {
		t.Fatalf("ops survived an owner change: head = %d", head)
	}
	if pending, _ := s.Outbox(ctx, "ws", 0); len(pending) != 0 {
		t.Fatalf("outbox survived an owner change: %s", ids(pending))
	}
	if _, ok, _ := s.Summaries(ctx, "ws"); ok {
		t.Fatal("summaries cache survived an owner change")
	}
}

func TestMigrationAddsWorkspaceFolders(t *testing.T) {
	path := tempDB(t)
	// A version 3 database as fase 3a left it, with a device already created.
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	for _, stmt := range []string{
		`create table device (id text primary key, name text not null, created_at text not null)`,
		`create table snapshots (workspace_id text primary key, seq integer not null, body text not null, fetched_at text not null)`,
		`create table ops (workspace_id text not null, seq integer not null, body text not null, primary key (workspace_id, seq))`,
		`create table outbox (workspace_id text not null, position integer primary key autoincrement, op_id text not null, body text not null, created_at text not null, unique (workspace_id, op_id))`,
		`create table me (id integer primary key check (id = 1), body text not null, fetched_at text not null)`,
		`create table owner (id integer primary key check (id = 1), user_id text not null)`,
		`create table schema_version (version integer primary key)`,
		`insert into schema_version (version) values (1), (2), (3)`,
		`insert into device (id, name, created_at) values ('dev-old', 'old', '2026-01-01T00:00:00Z')`,
	} {
		if _, err := db.Exec(stmt); err != nil {
			t.Fatal(err)
		}
	}
	must(t, db.Close())

	s := open(t, path)
	if d, err := s.Device(ctx); err != nil || d.ID != "dev-old" {
		t.Fatalf("device = %+v, %v", d, err)
	}
	if _, ok, err := s.WorkspaceFolder(ctx, "ws"); err != nil || ok {
		t.Fatalf("folder before link: ok=%v err=%v", ok, err)
	}
	must(t, s.SetWorkspaceFolder(ctx, "ws", "/code/app"))
	must(t, s.SetWorkspaceFolder(ctx, "ws", "/code/app-2"))
	if p, ok, err := s.WorkspaceFolder(ctx, "ws"); err != nil || !ok || p != "/code/app-2" {
		t.Fatalf("folder = %q %v %v", p, ok, err)
	}
	if _, ok, _ := s.WorkspaceFolder(ctx, "other"); ok {
		t.Fatal("another workspace got the folder")
	}
	must(t, s.Close())
	if p, ok, _ := open(t, path).WorkspaceFolder(ctx, "ws"); !ok || p != "/code/app-2" {
		t.Fatalf("folder after reopen = %q %v", p, ok)
	}
}

func TestPushCursors(t *testing.T) {
	st := open(t, filepath.Join(t.TempDir(), "teamup.db"))
	got, err := st.PushCursors(ctx, "ws")
	if err != nil || len(got) != 0 {
		t.Fatalf("empty = %v, %v", got, err)
	}
	at := time.Unix(1790000000, 0).UTC()
	want := map[string]localstore.PushCursor{
		"refs/remotes/origin/main": {SHA: "aaa", At: at},
		"refs/remotes/origin/feat": {SHA: "bbb", At: at.Add(time.Second)},
		"refs/remotes/origin/new":  {},
	}
	if err := st.SavePushCursors(ctx, "ws", want); err != nil {
		t.Fatal(err)
	}
	if err := st.SavePushCursors(ctx, "ws", map[string]localstore.PushCursor{"refs/remotes/origin/main": {SHA: "ccc", At: at}}); err != nil {
		t.Fatal(err)
	}
	got, _ = st.PushCursors(ctx, "ws")
	if got["refs/remotes/origin/main"].SHA != "ccc" || !got["refs/remotes/origin/feat"].At.Equal(at.Add(time.Second)) || len(got) != 3 {
		t.Fatalf("got %v", got)
	}
	if empty := got["refs/remotes/origin/new"]; empty.SHA != "" || !empty.At.IsZero() {
		t.Fatalf("an empty cursor must stay empty: %+v", empty)
	}
	if other, _ := st.PushCursors(ctx, "ws2"); len(other) != 0 {
		t.Fatalf("ws2 = %v", other)
	}
	if err := st.SetWorkspaceFolder(ctx, "ws", "/a"); err != nil {
		t.Fatal(err)
	}
	if err := st.SavePushCursors(ctx, "ws", want); err != nil {
		t.Fatal(err)
	}
	_ = st.SetWorkspaceFolder(ctx, "ws", "/a")
	if kept, _ := st.PushCursors(ctx, "ws"); len(kept) != 3 {
		t.Fatalf("same folder must keep cursors: %v", kept)
	}
	_ = st.SetWorkspaceFolder(ctx, "ws", "/b")
	if gone, _ := st.PushCursors(ctx, "ws"); len(gone) != 0 {
		t.Fatalf("new folder must drop cursors: %v", gone)
	}
}

func TestRecentFoldersAndTouch(t *testing.T) {
	ctx := context.Background()
	s, err := localstore.OpenSQLite(filepath.Join(t.TempDir(), "teamup.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if err := s.SetWorkspaceFolder(ctx, "ws-a", "/a"); err != nil {
		t.Fatal(err)
	}
	if err := s.SetWorkspaceFolder(ctx, "ws-b", "/b"); err != nil {
		t.Fatal(err)
	}
	// Touching a workspace without a row does nothing.
	if err := s.TouchWorkspace(ctx, "ws-none", time.Unix(300, 0)); err != nil {
		t.Fatal(err)
	}
	if err := s.TouchWorkspace(ctx, "ws-a", time.Unix(100, 0)); err != nil {
		t.Fatal(err)
	}
	if err := s.TouchWorkspace(ctx, "ws-b", time.Unix(200, 0)); err != nil {
		t.Fatal(err)
	}
	got, err := s.RecentFolders(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 || got[0].WorkspaceID != "ws-b" || got[1].WorkspaceID != "ws-a" ||
		got[0].LastOpenedAt == nil || !got[0].LastOpenedAt.Equal(time.Unix(200, 0)) || got[1].LocalPath != "/a" {
		t.Fatalf("RecentFolders = %+v", got)
	}
}

func TestLastSignIn(t *testing.T) {
	s := open(t, tempDB(t))
	lastSignIn := func() (string, string, bool) {
		t.Helper()
		email, reason, found, err := s.LastSignIn(ctx)
		must(t, err)
		return email, reason, found
	}
	if _, _, found := lastSignIn(); found {
		t.Fatal("a fresh store has a last sign-in")
	}
	must(t, s.MarkSignInExpired(ctx))
	if _, _, found := lastSignIn(); found {
		t.Fatal("MarkSignInExpired without a row created one")
	}
	must(t, s.SaveLastSignIn(ctx, "user@example.com"))
	if email, reason, found := lastSignIn(); !found || email != "user@example.com" || reason != "active" {
		t.Fatalf("after save = %q %q %v", email, reason, found)
	}
	must(t, s.MarkSignInExpired(ctx))
	if email, reason, _ := lastSignIn(); email != "user@example.com" || reason != "expired" {
		t.Fatalf("after expiry = %q %q", email, reason)
	}
	must(t, s.ClearLastSignIn(ctx))
	if _, _, found := lastSignIn(); found {
		t.Fatal("ClearLastSignIn kept the row")
	}
}

func TestAssignmentCursor(t *testing.T) {
	st := open(t, filepath.Join(t.TempDir(), "teamup.db"))
	if _, ok, err := st.AssignmentCursor(ctx, "ws"); err != nil || ok {
		t.Fatalf("absent cursor: ok = %v, err = %v", ok, err)
	}
	if err := st.SetAssignmentCursor(ctx, "ws", 40); err != nil {
		t.Fatal(err)
	}
	if err := st.SetAssignmentCursor(ctx, "ws", 41); err != nil {
		t.Fatal(err)
	}
	if seq, ok, err := st.AssignmentCursor(ctx, "ws"); err != nil || !ok || seq != 41 {
		t.Fatalf("cursor = %d, %v, %v", seq, ok, err)
	}
	if err := st.DeleteAssignmentCursor(ctx, "ws"); err != nil {
		t.Fatal(err)
	}
	if _, ok, _ := st.AssignmentCursor(ctx, "ws"); ok {
		t.Fatal("cursor survived the delete")
	}
}

func TestUnseenAssignments(t *testing.T) {
	st := open(t, filepath.Join(t.TempDir(), "teamup.db"))
	at := time.Date(2026, 11, 2, 12, 0, 0, 0, time.UTC)
	second := localstore.Assignment{WorkspaceID: "ws", TaskID: "t2", TaskTitle: "Two", ActorID: "u2", ActorName: "Ana", OpSeq: 9, At: at}
	first := localstore.Assignment{WorkspaceID: "other", TaskID: "t1", ActorID: "u2", OpSeq: 3, At: at}
	for _, a := range []localstore.Assignment{second, first} {
		if err := st.AddUnseenAssignment(ctx, a); err != nil {
			t.Fatal(err)
		}
	}
	got, err := st.UnseenAssignments(ctx)
	if err != nil || len(got) != 2 || got[0] != first || got[1] != second {
		t.Fatalf("unseen = %+v, %v", got, err)
	}

	second.ActorName, second.OpSeq = "Beto", 12
	if err := st.AddUnseenAssignment(ctx, second); err != nil {
		t.Fatal(err)
	}
	if got, _ := st.UnseenAssignments(ctx); len(got) != 2 || got[1] != second {
		t.Fatalf("after the upsert: %+v", got)
	}

	if err := st.SeeAssignment(ctx, "ws", "t2"); err != nil {
		t.Fatal(err)
	}
	if got, _ := st.UnseenAssignments(ctx); len(got) != 1 || got[0] != first {
		t.Fatalf("after seeing one: %+v", got)
	}
}

func TestAnotherAccountStartsWithNoAssignments(t *testing.T) {
	st := open(t, filepath.Join(t.TempDir(), "teamup.db"))
	if _, err := st.ClaimOwner(ctx, "user-1"); err != nil {
		t.Fatal(err)
	}
	if err := st.SetAssignmentCursor(ctx, "ws", 40); err != nil {
		t.Fatal(err)
	}
	if err := st.AddUnseenAssignment(ctx, localstore.Assignment{WorkspaceID: "ws", TaskID: "t", ActorID: "u", OpSeq: 1, At: time.Now()}); err != nil {
		t.Fatal(err)
	}
	if _, err := st.ClaimOwner(ctx, "user-2"); err != nil {
		t.Fatal(err)
	}
	if _, ok, _ := st.AssignmentCursor(ctx, "ws"); ok {
		t.Fatal("the other account's cursor survived")
	}
	if got, _ := st.UnseenAssignments(ctx); len(got) != 0 {
		t.Fatalf("the other account's marks survived: %+v", got)
	}
}

func TestLocalWorktrees(t *testing.T) {
	st := open(t, filepath.Join(t.TempDir(), "teamup.db"))
	at := time.Date(2026, 11, 2, 12, 0, 0, 0, time.UTC)
	if got, err := st.LocalWorktrees(ctx, "ws"); err != nil || len(got) != 0 {
		t.Fatalf("empty = %+v, %v", got, err)
	}
	second := localstore.LocalWorktree{WorkspaceID: "ws", Path: "/w/b", Name: "b", CreatedAt: at.Add(time.Hour)}
	first := localstore.LocalWorktree{WorkspaceID: "ws", Path: "/w/a", Name: "a", TaskID: "task-1", CreatedAt: at}
	other := localstore.LocalWorktree{WorkspaceID: "ws2", Path: "/w/c", Name: "c", CreatedAt: at}
	for _, w := range []localstore.LocalWorktree{second, first, other} {
		if err := st.SaveLocalWorktree(ctx, w); err != nil {
			t.Fatal(err)
		}
	}
	got, err := st.LocalWorktrees(ctx, "ws")
	if err != nil || len(got) != 2 || got[0] != first || got[1] != second {
		t.Fatalf("list = %+v, %v", got, err)
	}
	first.Name, first.TaskID = "renamed", ""
	if err := st.SaveLocalWorktree(ctx, first); err != nil {
		t.Fatal(err)
	}
	if got, _ := st.LocalWorktrees(ctx, "ws"); got[0] != first {
		t.Fatalf("after the upsert: %+v", got[0])
	}
	if err := st.DeleteLocalWorktree(ctx, "ws", "/w/a"); err != nil {
		t.Fatal(err)
	}
	if got, _ := st.LocalWorktrees(ctx, "ws"); len(got) != 1 || got[0] != second {
		t.Fatalf("after the delete: %+v", got)
	}
}

func TestAnotherAccountStartsWithNoWorktrees(t *testing.T) {
	st := open(t, filepath.Join(t.TempDir(), "teamup.db"))
	if _, err := st.ClaimOwner(ctx, "user-1"); err != nil {
		t.Fatal(err)
	}
	if err := st.SaveLocalWorktree(ctx, localstore.LocalWorktree{WorkspaceID: "ws", Path: "/w/a", Name: "a", CreatedAt: time.Now()}); err != nil {
		t.Fatal(err)
	}
	if _, err := st.ClaimOwner(ctx, "user-2"); err != nil {
		t.Fatal(err)
	}
	if got, _ := st.LocalWorktrees(ctx, "ws"); len(got) != 0 {
		t.Fatalf("the other account's rows survived: %+v", got)
	}
}

func TestSummariesCacheRoundTrip(t *testing.T) {
	path := tempDB(t)
	s := open(t, path)
	if _, ok, err := s.Summaries(ctx, "ws"); ok || err != nil {
		t.Fatalf("empty summaries = %v, %v", ok, err)
	}
	must(t, s.SaveSummaries(ctx, "ws", raw(`{"enabled":true}`)))
	must(t, s.SaveSummaries(ctx, "ws", raw(`{"enabled":false}`)))
	must(t, s.SaveSummaries(ctx, "other", raw(`{"enabled":true}`)))
	must(t, s.Close())

	s = open(t, path)
	got, ok, err := s.Summaries(ctx, "ws")
	if err != nil || !ok || string(got) != `{"enabled":false}` {
		t.Fatalf("summaries after reopen = %s, %v, %v", got, ok, err)
	}
}
