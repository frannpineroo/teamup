package ops_test

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
	"time"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/ops"
	"github.com/frannpineroo/teamup/server/internal/seed"
	"github.com/frannpineroo/teamup/server/internal/store"
	"github.com/frannpineroo/teamup/server/internal/store/memstore"
)

func seeded(t *testing.T) store.Store {
	t.Helper()
	st := memstore.New()
	if err := seed.Run(context.Background(), st, time.Now()); err != nil {
		t.Fatal(err)
	}
	return st
}

func apply(t *testing.T, st store.Store, actor string, batch ...domain.Op) ([]domain.Op, int64) {
	t.Helper()
	applied, seq, err := ops.ApplyBatch(context.Background(), st, seed.WorkspaceID, actor, domain.ActorUser, "web", batch)
	if err != nil {
		t.Fatal(err)
	}
	return applied, seq
}

func TestApplyTaskCreate(t *testing.T) {
	st := seeded(t)
	applied, seq := apply(t, st, seed.DefaultUserID, domain.Op{
		ID: "op-task-1", Op: domain.OpTaskCreate, EntityID: "task-new",
		Payload: json.RawMessage(`{"title":"New card"}`),
	})
	if seq < 1 || len(applied) != 1 || applied[0].Seq != seq {
		t.Fatalf("applied=%v seq=%d", applied, seq)
	}
	if applied[0].EntityType != "task" || applied[0].ActorID != seed.DefaultUserID {
		t.Fatalf("got %+v", applied[0])
	}
	got, err := st.Snapshot(context.Background(), seed.WorkspaceID, seed.DefaultUserID)
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, tsk := range got.Tasks {
		if tsk.ID == "task-new" && tsk.Title == "New card" {
			found = true
		}
	}
	if !found {
		t.Fatal("task not in snapshot")
	}
	evFound := false
	for _, ev := range got.Events {
		if ev.ID == "ev_op-task-1" && ev.Verb == "task.create" {
			evFound = true
		}
	}
	if !evFound {
		t.Fatal("missing task.create event")
	}
}

func TestApplyIdempotent(t *testing.T) {
	st := seeded(t)
	op := domain.Op{
		ID: "op-task-dup", Op: domain.OpTaskCreate, EntityID: "task-dup",
		Payload: json.RawMessage(`{"title":"Once"}`),
	}
	first, seq1 := apply(t, st, seed.DefaultUserID, op)
	second, seq2 := apply(t, st, seed.DefaultUserID, op)
	if seq1 != seq2 || first[0].Seq != second[0].Seq {
		t.Fatalf("seq %d vs %d", seq1, seq2)
	}
	got, err := st.Snapshot(context.Background(), seed.WorkspaceID, seed.DefaultUserID)
	if err != nil {
		t.Fatal(err)
	}
	n := 0
	for _, tsk := range got.Tasks {
		if tsk.ID == "task-dup" {
			n++
		}
	}
	if n != 1 {
		t.Fatalf("duplicate tasks: %d", n)
	}
}

func TestApplyNotMember(t *testing.T) {
	st := seeded(t)
	_, _, err := ops.ApplyBatch(context.Background(), st, seed.WorkspaceID, "stranger", domain.ActorUser, "web",
		[]domain.Op{{ID: "op-x", Op: domain.OpTaskCreate, EntityID: "t", Payload: json.RawMessage(`{"title":"x"}`)}})
	if !errors.Is(err, ops.ErrNotMember) {
		t.Fatalf("err = %v", err)
	}
}

func TestApplyUnknownKind(t *testing.T) {
	st := seeded(t)
	_, _, err := ops.ApplyBatch(context.Background(), st, seed.WorkspaceID, seed.DefaultUserID, domain.ActorUser, "web",
		[]domain.Op{{ID: "op-bad", Op: "nope.create", EntityID: "t", Payload: json.RawMessage(`{}`)}})
	if !errors.Is(err, ops.ErrInvalid) {
		t.Fatalf("err = %v", err)
	}
}

func TestApplyBatchRollback(t *testing.T) {
	st := seeded(t)
	_, _, err := ops.ApplyBatch(context.Background(), st, seed.WorkspaceID, seed.DefaultUserID, domain.ActorUser, "web",
		[]domain.Op{
			{ID: "op-ok", Op: domain.OpTaskCreate, EntityID: "task-roll", Payload: json.RawMessage(`{"title":"A"}`)},
			{ID: "op-bad", Op: "nope.create", EntityID: "x", Payload: json.RawMessage(`{}`)},
		})
	if !errors.Is(err, ops.ErrInvalid) {
		t.Fatalf("err = %v", err)
	}
	got, err := st.Snapshot(context.Background(), seed.WorkspaceID, seed.DefaultUserID)
	if err != nil {
		t.Fatal(err)
	}
	for _, tsk := range got.Tasks {
		if tsk.ID == "task-roll" {
			t.Fatal("rolled-back task leaked")
		}
	}
}

func TestApplyReviewDecide(t *testing.T) {
	st := seeded(t)
	applied, _ := apply(t, st, seed.DefaultUserID, domain.Op{
		ID: "op-rev-1", Op: domain.OpReviewDecide, EntityID: "rd-1",
		Payload: json.RawMessage(`{"filePath":"src/pay.go","commitSha":"abc","decision":"accepted"}`),
	})
	if applied[0].Op != domain.OpReviewDecide {
		t.Fatalf("got %s", applied[0].Op)
	}
	got, err := st.Snapshot(context.Background(), seed.WorkspaceID, seed.DefaultUserID)
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, d := range got.ReviewDecisions {
		if d.ID == "rd-1" && d.Decision == domain.ReviewAccepted {
			found = true
		}
	}
	if !found {
		t.Fatal("decision missing")
	}
	evFound := false
	for _, ev := range got.Events {
		if ev.Verb == "file.reviewed" && ev.ID == "ev_op-rev-1" {
			evFound = true
		}
	}
	if !evFound {
		t.Fatal("missing file.reviewed event")
	}
}

func TestAllOpKinds(t *testing.T) {
	st := seeded(t)
	now := time.Now().UTC().Format(time.RFC3339)
	steps := []domain.Op{
		{ID: "k-task-c", Op: domain.OpTaskCreate, EntityID: "task-kinds", Payload: json.RawMessage(`{"title":"Kinds"}`)},
		{ID: "k-task-u", Op: domain.OpTaskUpdate, EntityID: "task-kinds", Payload: json.RawMessage(`{"status":"in_progress"}`)},
		{ID: "k-task-a", Op: domain.OpTaskAssign, EntityID: "task-kinds", Payload: json.RawMessage(`{"actorId":"sofia","actorKind":"user"}`)},
		{ID: "k-file-a", Op: domain.OpTaskFileAdd, EntityID: "task-kinds", Payload: json.RawMessage(`{"filePath":"a.go"}`)},
		{ID: "k-check-a", Op: domain.OpChecklistAdd, EntityID: "cl-kinds", Payload: json.RawMessage(`{"taskId":"task-kinds","text":"do it"}`)},
		{ID: "k-check-u", Op: domain.OpChecklistUpdate, EntityID: "cl-kinds", Payload: json.RawMessage(`{"done":true}`)},
		{ID: "k-th-c", Op: domain.OpThreadCreate, EntityID: "thread-kinds", Payload: json.RawMessage(`{"kind":"chat","visibility":"org","title":"Kinds"}`)},
		{ID: "k-th-u", Op: domain.OpThreadUpdate, EntityID: "thread-kinds", Payload: json.RawMessage(`{"title":"Kinds 2"}`)},
		{ID: "k-th-pa", Op: domain.OpThreadParticipantAdd, EntityID: "thread-kinds", Payload: json.RawMessage(`{"actorId":"martin","actorKind":"user"}`)},
		{ID: "k-th-ca", Op: domain.OpThreadContextAdd, EntityID: "thread-kinds", Payload: json.RawMessage(`{"kind":"file","value":"a.go"}`)},
		{ID: "k-th-cu", Op: domain.OpThreadConfigUpdate, EntityID: "thread-kinds", Payload: json.RawMessage(`{"model":"opus"}`)},
		{ID: "k-th-r", Op: domain.OpThreadRead, EntityID: "thread-kinds", Payload: json.RawMessage(`{"lastReadAt":"` + now + `"}`)},
		{ID: "k-msg-c", Op: domain.OpMessageCreate, EntityID: "msg-kinds", Payload: json.RawMessage(`{"threadId":"thread-kinds","body":"hi"}`)},
		{ID: "k-msg-u", Op: domain.OpMessageUpdate, EntityID: "msg-kinds", Payload: json.RawMessage(`{"body":"hi!"}`)},
		{ID: "k-rev", Op: domain.OpReviewDecide, EntityID: "rd-kinds", Payload: json.RawMessage(`{"filePath":"a.go","commitSha":"sha","decision":"accepted"}`)},
		{ID: "k-run-s", Op: domain.OpAgentRunStart, EntityID: "run-kinds", Payload: json.RawMessage(`{"agentId":"backend","taskId":"task-kinds"}`)},
		{ID: "k-run-u", Op: domain.OpAgentRunUpdate, EntityID: "run-kinds", Payload: json.RawMessage(`{"status":"succeeded"}`)},
		{ID: "k-th-cr", Op: domain.OpThreadContextRemove, EntityID: "thread-kinds", Payload: json.RawMessage(`{"kind":"file","value":"a.go"}`)},
		{ID: "k-th-pr", Op: domain.OpThreadParticipantRemove, EntityID: "thread-kinds", Payload: json.RawMessage(`{"actorId":"martin"}`)},
		{ID: "k-file-r", Op: domain.OpTaskFileRemove, EntityID: "task-kinds", Payload: json.RawMessage(`{"filePath":"a.go"}`)},
		{ID: "k-check-r", Op: domain.OpChecklistRemove, EntityID: "cl-kinds", Payload: json.RawMessage(`{}`)},
		{ID: "k-task-un", Op: domain.OpTaskUnassign, EntityID: "task-kinds", Payload: json.RawMessage(`{"actorId":"sofia"}`)},
	}
	seen := map[domain.OpKind]bool{}
	for _, op := range steps {
		apply(t, st, seed.DefaultUserID, op)
		seen[op.Op] = true
	}
	for _, k := range domain.AllOpKinds {
		if !seen[k] {
			t.Errorf("kind %s not exercised", k)
		}
	}

	var run *domain.AgentRun
	err := st.Apply(context.Background(), seed.WorkspaceID, func(ctx context.Context, tx store.Tx) error {
		var e error
		run, e = tx.GetAgentRun(ctx, "run-kinds")
		return e
	})
	if err != nil {
		t.Fatal(err)
	}
	if run.Status != domain.RunSucceeded || run.AgentID != "backend" {
		t.Fatalf("run = %+v", run)
	}
}

func TestPrivateThreadForbidden(t *testing.T) {
	st := seeded(t)
	apply(t, st, seed.DefaultUserID, domain.Op{
		ID: "priv-th", Op: domain.OpThreadCreate, EntityID: "thread-priv",
		Payload: json.RawMessage(`{"kind":"chat","visibility":"private","title":"Secret"}`),
	})
	apply(t, st, seed.DefaultUserID, domain.Op{
		ID: "priv-msg", Op: domain.OpMessageCreate, EntityID: "msg-priv",
		Payload: json.RawMessage(`{"threadId":"thread-priv","body":"shh"}`),
	})
	_, _, err := ops.ApplyBatch(context.Background(), st, seed.WorkspaceID, "martin", domain.ActorUser, "web",
		[]domain.Op{{ID: "priv-msg-m", Op: domain.OpMessageCreate, EntityID: "msg-priv-m",
			Payload: json.RawMessage(`{"threadId":"thread-priv","body":"nope"}`)}})
	if !errors.Is(err, ops.ErrForbidden) {
		t.Fatalf("err = %v", err)
	}
}
