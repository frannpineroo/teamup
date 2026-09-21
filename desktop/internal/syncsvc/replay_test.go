package syncsvc_test

import (
	"encoding/json"
	"slices"
	"testing"
	"time"

	"github.com/frannpineroo/teamup/desktop/internal/localstore"
	"github.com/frannpineroo/teamup/desktop/internal/syncsvc"
)

func TestResumeReplaysLocalOpsThenOutbox(t *testing.T) {
	srv, w, rec, st := setup(t)
	srv.Close() // offline: nothing live may interleave with the replay
	must(t, st.ReplaceSnapshot(ctx, "ws", localstore.Snapshot{Seq: 5, Body: raw(`{"seq":5}`)}))
	must(t, st.AppendOps(ctx, "ws", []localstore.Op{
		{Seq: 6, Body: raw(`{"id":"s6","seq":6}`)},
		{Seq: 7, Body: raw(`{"id":"s7","seq":7}`)},
	}))
	must(t, st.Enqueue(ctx, "ws", []localstore.OutboxOp{{ID: "local-1", Body: raw(`{"id":"local-1"}`)}}))

	must(t, w.Resume(ctx, 6))
	if got := rec.opIDs(syncsvc.EventOps); !slices.Equal(got, []string{"s7", "local-1"}) {
		t.Fatalf("replayed = %v, want [s7 local-1]", got)
	}
}

func TestCompactionAboveThreshold(t *testing.T) {
	srv, w, rec, st := setup(t, func(c *syncsvc.Config) { c.CompactAt = 3 })
	must(t, w.Resume(ctx, 0))
	rec.waitStatus(t, "live")
	srv.Push(raw(`{"id":"c1","seq":1}`), raw(`{"id":"c2","seq":2}`), raw(`{"id":"c3","seq":3}`))
	rec.waitEvent(t, syncsvc.EventOps)
	if srv.SnapshotCalls() != 0 {
		t.Fatal("compacted at the threshold, want only above it")
	}
	srv.Push(raw(`{"id":"c4","seq":4}`))
	rec.waitEvent(t, syncsvc.EventOps)

	deadline := time.Now().Add(waitTimeout)
	for time.Now().Before(deadline) && srv.SnapshotCalls() == 0 {
		time.Sleep(5 * time.Millisecond)
	}
	if srv.SnapshotCalls() != 1 {
		t.Fatalf("snapshot calls = %d, want 1", srv.SnapshotCalls())
	}
	snap, _, _ := st.Snapshot(ctx, "ws")
	if n, _ := st.OpCount(ctx, "ws"); snap.Seq != 4 || n != 0 {
		t.Fatalf("after compaction snapshot seq %d, ops %d; want 4 and 0", snap.Seq, n)
	}
}

func TestPresenceHeartbeat(t *testing.T) {
	srv, w, rec, _ := setup(t, func(c *syncsvc.Config) { c.Heartbeat = 20 * time.Millisecond })
	w.PublishPresence(raw(`{"state":"working","activity":"offline edit"}`)) // not connected: must not block
	must(t, w.Resume(ctx, 0))
	rec.waitStatus(t, "live")
	w.PublishPresence(raw(`{"state":"working","activity":"editing"}`))

	got := 0
	timeout := time.After(waitTimeout)
	for got < 3 {
		select {
		case frame := <-srv.Presence():
			var p struct{ Type, State, Activity string }
			must(t, json.Unmarshal(frame, &p))
			if p.Type != "presence" || p.State != "working" {
				t.Fatalf("presence frame = %s", frame)
			}
			if p.Activity == "editing" {
				got++
			}
		case <-timeout:
			t.Fatalf("got %d heartbeat frames, want >= 3", got)
		}
	}
}

func TestTypingDroppedWhenOffline(t *testing.T) {
	srv, w, rec, _ := setup(t)
	start := time.Now()
	w.Typing("thread-offline")
	if time.Since(start) > 100*time.Millisecond {
		t.Fatal("Typing blocked while offline")
	}
	must(t, w.Resume(ctx, 0))
	rec.waitStatus(t, "live")
	w.Typing("thread-online")
	select {
	case frame := <-srv.Typing():
		var f struct{ Type, ThreadID string }
		must(t, json.Unmarshal(frame, &f))
		if f.Type != "typing" || f.ThreadID != "thread-online" {
			t.Fatalf("typing frame = %s (the offline one must be dropped)", frame)
		}
	case <-time.After(waitTimeout):
		t.Fatal("typing frame never reached the server")
	}
}
