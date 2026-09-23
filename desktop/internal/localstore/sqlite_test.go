package localstore_test

import (
	"context"
	"encoding/json"
	"path/filepath"
	"strings"
	"testing"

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
}
