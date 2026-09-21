package syncsvc_test

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"testing"
	"time"

	"github.com/frannpineroo/teamup/desktop/internal/auth"
	"github.com/frannpineroo/teamup/desktop/internal/localstore"
	"github.com/frannpineroo/teamup/desktop/internal/syncsvc"
)

func taskOp(id string) json.RawMessage {
	return raw(fmt.Sprintf(`{"id":%q,"op":"task.create","entityId":"task-%s","payload":{"title":%q}}`, id, id, id))
}

func taskOps(n int) []json.RawMessage {
	ops := make([]json.RawMessage, n)
	for i := range ops {
		ops[i] = taskOp(fmt.Sprintf("op-%03d", i))
	}
	return ops
}

func waitOutboxEmpty(t *testing.T, st localstore.Store) {
	t.Helper()
	deadline := time.Now().Add(waitTimeout)
	for time.Now().Before(deadline) {
		if left, _ := st.Outbox(ctx, "ws", 0); len(left) == 0 {
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
	left, _ := st.Outbox(ctx, "ws", 0)
	t.Fatalf("outbox still holds %d ops", len(left))
}

func TestMutateDrainsInBatchesOf100(t *testing.T) {
	srv, w, rec, st := setup(t)
	must(t, w.Resume(ctx, 0))
	rec.waitStatus(t, "live")
	must(t, w.Mutate(ctx, taskOps(250)))
	waitOutboxEmpty(t, st)
	if got := srv.BatchSizes(); !slices.Equal(got, []int{100, 100, 50}) {
		t.Fatalf("batches = %v", got)
	}
	if got := srv.AcceptedIDs(); len(got) != 250 || got[0] != "op-000" || got[249] != "op-249" {
		t.Fatalf("accepted %d ops, first %v", len(got), got[:1])
	}
}

func TestMutateBeforeConnectingWaitsForTheStream(t *testing.T) {
	srv, w, rec, st := setup(t)
	must(t, w.Mutate(ctx, []json.RawMessage{taskOp("a"), taskOp("b")}))
	time.Sleep(50 * time.Millisecond)
	if n := len(srv.BatchSizes()); n != 0 {
		t.Fatalf("drained %d batches while not connected", n)
	}
	must(t, w.Resume(ctx, 0))
	waitOutboxEmpty(t, st)
	if got := srv.AcceptedIDs(); !slices.Equal(got, []string{"a", "b"}) {
		t.Fatalf("accepted = %v", got)
	}
	rec.waitStatus(t, "live")
}

func TestDrainBacksOffOn5xxAnd429(t *testing.T) {
	srv, w, rec, st := setup(t)
	must(t, w.Resume(ctx, 0))
	rec.waitStatus(t, "live")
	before := rec.sleepCount()
	srv.SetFailNext(http.StatusServiceUnavailable, http.StatusTooManyRequests)
	must(t, w.Mutate(ctx, []json.RawMessage{taskOp("retry-me")}))
	waitOutboxEmpty(t, st)
	if got := rec.sleepCount() - before; got != 2 {
		t.Fatalf("backoff sleeps = %d, want 2", got)
	}
	if got := srv.AcceptedIDs(); !slices.Equal(got, []string{"retry-me"}) {
		t.Fatalf("accepted = %v", got)
	}
}

func TestRejectedOpIsIsolated(t *testing.T) {
	srv, w, rec, st := setup(t)
	srv.SetReject(map[string]int{"bad": http.StatusForbidden})
	must(t, w.Resume(ctx, 0))
	rec.waitStatus(t, "live")
	must(t, w.Mutate(ctx, []json.RawMessage{taskOp("good-1"), taskOp("bad"), taskOp("good-2")}))
	waitOutboxEmpty(t, st)
	if got := srv.AcceptedIDs(); !slices.Equal(got, []string{"good-1", "good-2"}) {
		t.Fatalf("accepted = %v", got)
	}
	s := rec.waitFor(t, "resync after rejection", func(e event) bool {
		s, ok := e.data.(syncsvc.Status)
		return ok && s.Resync
	}).data.(syncsvc.Status)
	if s.Detail == "" {
		t.Fatalf("status after rejection = %+v, want a detail", s)
	}
}

func TestDrain401RefreshesOnce(t *testing.T) {
	srv, w, rec, st := setup(t)
	must(t, w.Resume(ctx, 0))
	rec.waitStatus(t, "live")
	srv.ExpireAccessTokens()
	must(t, w.Mutate(ctx, []json.RawMessage{taskOp("after-expiry")}))
	waitOutboxEmpty(t, st)
	if got := srv.AcceptedIDs(); !slices.Equal(got, []string{"after-expiry"}) {
		t.Fatalf("accepted = %v", got)
	}
	if got := srv.Rotations(); got != 2 {
		t.Fatalf("rotations = %d, want 2 (restore + one refresh)", got)
	}
}

func TestMutateRejectsOpsWithoutID(t *testing.T) {
	_, w, _, st := setup(t)
	err := w.Mutate(ctx, []json.RawMessage{raw(`{"op":"task.create"}`)})
	var he *auth.HTTPError
	if !errors.As(err, &he) || he.Code != "bad_request" {
		t.Fatalf("mutate without id = %v, want bad_request", err)
	}
	if left, _ := st.Outbox(ctx, "ws", 0); len(left) != 0 {
		t.Fatal("op without id was queued")
	}
}
