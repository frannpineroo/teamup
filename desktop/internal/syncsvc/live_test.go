package syncsvc_test

import (
	"net/http"
	"reflect"
	"testing"
	"time"

	"github.com/frannpineroo/teamup/desktop/internal/localstore"
	"github.com/frannpineroo/teamup/desktop/internal/syncsvc"
)

func TestSnapshotLocalFirst(t *testing.T) {
	srv, w, _, st := setup(t)
	srv.Push(raw(`{"id":"s1","seq":7}`))

	got, err := w.Snapshot(ctx)
	if err != nil || !hasSubstring(got, `"seq":7`) {
		t.Fatalf("fetched snapshot = %s, %v", got, err)
	}
	stored, ok, _ := st.Snapshot(ctx, "ws")
	if !ok || stored.Seq != 7 {
		t.Fatalf("stored snapshot = %+v, %v", stored, ok)
	}

	srv.Close()
	again, err := w.Snapshot(ctx)
	if err != nil || !hasSubstring(again, `"seq":7`) {
		t.Fatalf("offline snapshot = %s, %v", again, err)
	}
	if srv.SnapshotCalls() != 1 {
		t.Fatalf("snapshot calls = %d, want 1 (second read is local)", srv.SnapshotCalls())
	}
}

func TestLiveOpsStoredThenEmitted(t *testing.T) {
	srv, w, rec, st := setup(t)
	must(t, w.Resume(ctx, 0))
	rec.waitStatus(t, "live")
	srv.Push(raw(`{"id":"o1","seq":1}`))
	evt := rec.waitEvent(t, syncsvc.EventOps)
	if !containsID(evt, "o1") {
		t.Fatalf("ops event = %v", evt)
	}
	if h, _ := st.Head(ctx, "ws"); h != 1 {
		t.Fatalf("op not stored before emit, head = %d", h)
	}
}

func TestMissedGapArrivesAsOps(t *testing.T) {
	srv, w, rec, st := setup(t)
	srv.Push(raw(`{"id":"g1","seq":1}`), raw(`{"id":"g2","seq":2}`), raw(`{"id":"g3","seq":3}`))
	must(t, st.AppendOps(ctx, "ws", []localstore.Op{{Seq: 1, Body: raw(`{"id":"g1","seq":1}`)}}))

	must(t, w.Resume(ctx, 1))
	rec.waitStatus(t, "syncing")
	evt := rec.waitEvent(t, syncsvc.EventOps)
	if containsID(evt, "g1") || !containsID(evt, "g2") || !containsID(evt, "g3") {
		t.Fatalf("gap = %v, want g2 and g3 only", evt)
	}
	rec.waitStatus(t, "live")
	if h, _ := st.Head(ctx, "ws"); h != 3 {
		t.Fatalf("head after gap = %d", h)
	}
}

func TestResyncReplacesSnapshot(t *testing.T) {
	srv, w, rec, st := setup(t)
	srv.Push(raw(`{"id":"r50","seq":50}`))
	srv.SetResync(true)
	must(t, st.ReplaceSnapshot(ctx, "ws", localstore.Snapshot{Seq: 5, Body: raw(`{"seq":5}`)}))
	must(t, st.AppendOps(ctx, "ws", []localstore.Op{{Seq: 6, Body: raw(`{"id":"old","seq":6}`)}}))

	must(t, w.Resume(ctx, 6))
	status := rec.waitFor(t, "resync status", func(e event) bool {
		s, ok := e.data.(syncsvc.Status)
		return ok && s.Resync
	}).data.(syncsvc.Status)
	if status.Status != "syncing" {
		t.Fatalf("resync status = %+v", status)
	}
	snap, _, _ := st.Snapshot(ctx, "ws")
	if snap.Seq != 50 {
		t.Fatalf("snapshot seq after resync = %d", snap.Seq)
	}
	if n, _ := st.OpCount(ctx, "ws"); n != 0 {
		t.Fatalf("local ops after resync = %d, want 0", n)
	}
}

func TestReconnectAfterDrop(t *testing.T) {
	srv, w, rec, st := setup(t)
	must(t, w.Resume(ctx, 0))
	rec.waitStatus(t, "live")
	srv.Push(raw(`{"id":"before","seq":1}`))
	rec.waitEvent(t, syncsvc.EventOps)

	srv.DropStreams()
	srv.Push(raw(`{"id":"while-down","seq":2}`)) // nobody is connected: only the gap can deliver it
	rec.waitStatus(t, "offline")
	rec.waitStatus(t, "connecting")
	evt := rec.waitEvent(t, syncsvc.EventOps)
	if !containsID(evt, "while-down") || containsID(evt, "before") {
		t.Fatalf("reconnect gap = %v, want only while-down (hello must carry head 1)", evt)
	}
	rec.waitStatus(t, "live")
	if rec.sleepCount() == 0 {
		t.Fatal("reconnect did not back off")
	}
	if h, _ := st.Head(ctx, "ws"); h != 2 {
		t.Fatalf("head = %d", h)
	}
}

func TestParticipantAddRefreshesSnapshot(t *testing.T) {
	srv, w, rec, _ := setup(t)
	must(t, w.Resume(ctx, 0))
	rec.waitStatus(t, "live")
	before := srv.SnapshotCalls()
	srv.Push(raw(`{"id":"p1","seq":1,"op":"thread.participant.add","entityId":"group-1","payload":{"actorId":"user-9"}}`))
	rec.waitFor(t, "resync status", func(e event) bool {
		s, ok := e.data.(syncsvc.Status)
		return ok && s.Resync
	})
	if srv.SnapshotCalls() <= before {
		t.Fatal("snapshot was not refetched")
	}
}

func TestOtherOpsDoNotRefreshSnapshot(t *testing.T) {
	srv, w, rec, _ := setup(t)
	must(t, w.Resume(ctx, 0))
	rec.waitStatus(t, "live")
	before := srv.SnapshotCalls()
	srv.Push(raw(`{"id":"m1","seq":1,"op":"message.create","entityId":"msg-1","payload":{}}`))
	rec.waitEvent(t, syncsvc.EventOps)
	if srv.SnapshotCalls() != before {
		t.Fatal("a plain op refetched the snapshot")
	}
}

func TestResyncFrameRefetchesSnapshot(t *testing.T) {
	srv, w, rec, _ := setup(t)
	must(t, w.Resume(ctx, 0))
	rec.waitStatus(t, "live")
	before := srv.SnapshotCalls()
	srv.SendFrame(map[string]string{"type": "resync"})
	rec.waitFor(t, "resync status", func(e event) bool {
		s, ok := e.data.(syncsvc.Status)
		return ok && s.Resync
	})
	if srv.SnapshotCalls() <= before {
		t.Fatal("snapshot was not refetched")
	}
}

func TestRevokedFrameStopsReconnecting(t *testing.T) {
	srv, w, rec, _ := setup(t)
	must(t, w.Resume(ctx, 0))
	rec.waitStatus(t, "live")
	sleeps := rec.sleepCount()
	srv.SendFrame(map[string]string{"type": "revoked"})
	rec.waitFor(t, "revoked status", func(e event) bool {
		s, ok := e.data.(syncsvc.Status)
		return ok && s.Revoked
	})
	// A reconnect always backs off first; none follows a revoke.
	time.Sleep(200 * time.Millisecond)
	if rec.sleepCount() != sleeps {
		t.Fatalf("backed off to reconnect after revoke: %d sleeps, had %d", rec.sleepCount(), sleeps)
	}
}

func TestStreamRefusedWithForbiddenIsRevoked(t *testing.T) {
	srv, w, rec, _ := setup(t)
	srv.RefuseStreams(http.StatusForbidden)
	must(t, w.Resume(ctx, 0))
	rec.waitFor(t, "revoked status", func(e event) bool {
		s, ok := e.data.(syncsvc.Status)
		return ok && s.Revoked
	})
}

func TestRejectedRefreshCallsOnSignedOutOnce(t *testing.T) {
	calls := make(chan struct{}, 4)
	srv, w, rec, _ := setup(t, func(c *syncsvc.Config) {
		c.OnSignedOut = func() { calls <- struct{}{} }
	})
	must(t, w.Resume(ctx, 0))
	rec.waitStatus(t, "live")
	srv.RejectRefresh(true)
	srv.ExpireAccessTokens()
	srv.DropStreams()
	select {
	case <-calls:
	case <-time.After(5 * time.Second):
		t.Fatal("OnSignedOut was not called")
	}
	rec.waitStatus(t, "error")
	select {
	case <-calls:
		t.Fatal("OnSignedOut was called twice")
	case <-time.After(200 * time.Millisecond):
	}
}

func TestWelcomeFeaturesAreKept(t *testing.T) {
	srv, w, rec, _ := setup(t)
	if f := w.Features(); f.Summaries || f.SummarySendCode {
		t.Fatalf("features before welcome = %+v", f)
	}
	srv.SetFeatures(map[string]bool{"summaries": true, "summarySendCode": true})
	must(t, w.Resume(ctx, 0))
	rec.waitStatus(t, "live")
	if f := w.Features(); !f.Summaries || !f.SummarySendCode {
		t.Fatalf("features after welcome = %+v", f)
	}
}

func TestSummaryFrameEmitsEvent(t *testing.T) {
	srv, w, rec, _ := setup(t)
	must(t, w.Resume(ctx, 0))
	rec.waitStatus(t, "live")
	srv.SendFrame(map[string]any{"type": "summary", "scope": "branch", "subjectId": "feat/x", "status": "ready", "generatedAt": "2026-11-19T10:00:00Z"})
	got := rec.waitEvent(t, syncsvc.EventSummary)
	want := map[string]any{"workspaceId": "ws", "scope": "branch", "subjectId": "feat/x", "status": "ready", "generatedAt": "2026-11-19T10:00:00Z"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("summary event = %#v, want %#v", got, want)
	}
}
