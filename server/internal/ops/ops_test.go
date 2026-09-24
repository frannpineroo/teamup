package ops_test

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
	"time"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/ops"
	"github.com/frannpineroo/teamup/server/internal/store"
	"github.com/frannpineroo/teamup/server/internal/store/memstore"
	"github.com/frannpineroo/teamup/server/internal/testfixture"
)

func seeded(t *testing.T) store.Store {
	t.Helper()
	st := memstore.New()
	if err := testfixture.Load(context.Background(), st, time.Now()); err != nil {
		t.Fatal(err)
	}
	return st
}

func apply(t *testing.T, st store.Store, actor string, batch ...domain.Op) ([]domain.Op, int64) {
	t.Helper()
	applied, seq, err := ops.ApplyBatch(context.Background(), st, testfixture.WorkspaceID, actor, domain.ActorUser, "web", batch)
	if err != nil {
		t.Fatal(err)
	}
	return applied, seq
}

func TestApplyTaskCreate(t *testing.T) {
	st := seeded(t)
	applied, seq := apply(t, st, testfixture.DefaultUserID, domain.Op{
		ID: "op-task-1", Op: domain.OpTaskCreate, EntityID: "task-new",
		Payload: json.RawMessage(`{"title":"New card"}`),
	})
	if seq < 1 || len(applied) != 1 || applied[0].Seq != seq {
		t.Fatalf("applied=%v seq=%d", applied, seq)
	}
	if applied[0].EntityType != "task" || applied[0].ActorID != testfixture.DefaultUserID {
		t.Fatalf("got %+v", applied[0])
	}
	got, err := st.Snapshot(context.Background(), testfixture.WorkspaceID, testfixture.DefaultUserID)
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
	first, seq1 := apply(t, st, testfixture.DefaultUserID, op)
	second, seq2 := apply(t, st, testfixture.DefaultUserID, op)
	if seq1 != seq2 || first[0].Seq != second[0].Seq {
		t.Fatalf("seq %d vs %d", seq1, seq2)
	}
	got, err := st.Snapshot(context.Background(), testfixture.WorkspaceID, testfixture.DefaultUserID)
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
	_, _, err := ops.ApplyBatch(context.Background(), st, testfixture.WorkspaceID, "stranger", domain.ActorUser, "web",
		[]domain.Op{{ID: "op-x", Op: domain.OpTaskCreate, EntityID: "t", Payload: json.RawMessage(`{"title":"x"}`)}})
	if !errors.Is(err, ops.ErrNotMember) {
		t.Fatalf("err = %v", err)
	}
}

func TestApplyUnknownKind(t *testing.T) {
	st := seeded(t)
	_, _, err := ops.ApplyBatch(context.Background(), st, testfixture.WorkspaceID, testfixture.DefaultUserID, domain.ActorUser, "web",
		[]domain.Op{{ID: "op-bad", Op: "nope.create", EntityID: "t", Payload: json.RawMessage(`{}`)}})
	if !errors.Is(err, ops.ErrInvalid) {
		t.Fatalf("err = %v", err)
	}
}

func TestApplyBatchRollback(t *testing.T) {
	st := seeded(t)
	_, _, err := ops.ApplyBatch(context.Background(), st, testfixture.WorkspaceID, testfixture.DefaultUserID, domain.ActorUser, "web",
		[]domain.Op{
			{ID: "op-ok", Op: domain.OpTaskCreate, EntityID: "task-roll", Payload: json.RawMessage(`{"title":"A"}`)},
			{ID: "op-bad", Op: "nope.create", EntityID: "x", Payload: json.RawMessage(`{}`)},
		})
	if !errors.Is(err, ops.ErrInvalid) {
		t.Fatalf("err = %v", err)
	}
	got, err := st.Snapshot(context.Background(), testfixture.WorkspaceID, testfixture.DefaultUserID)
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
	applied, _ := apply(t, st, testfixture.DefaultUserID, domain.Op{
		ID: "op-rev-1", Op: domain.OpReviewDecide, EntityID: "rd-1",
		Payload: json.RawMessage(`{"filePath":"src/pay.go","commitSha":"abc","decision":"accepted"}`),
	})
	if applied[0].Op != domain.OpReviewDecide {
		t.Fatalf("got %s", applied[0].Op)
	}
	got, err := st.Snapshot(context.Background(), testfixture.WorkspaceID, testfixture.DefaultUserID)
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

func TestApplyMessageUpdateOnlyByAuthor(t *testing.T) {
	st := seeded(t)
	ctx := context.Background()
	now := time.Now()
	other := "test-user-2"
	if err := st.CreateUser(ctx, &domain.User{ID: other, Email: other + "@teamup.dev", Name: other, CreatedAt: now}); err != nil {
		t.Fatal(err)
	}
	if err := st.PutOrgMembership(ctx, &domain.OrgMembership{OrgID: testfixture.OrgID, UserID: other, Role: domain.RoleMember, CreatedAt: now}); err != nil {
		t.Fatal(err)
	}
	if err := st.PutWorkspaceMembership(ctx, &domain.WorkspaceMembership{WorkspaceID: testfixture.WorkspaceID, UserID: other, Role: domain.RoleMember, CreatedAt: now}); err != nil {
		t.Fatal(err)
	}
	apply(t, st, testfixture.DefaultUserID,
		domain.Op{ID: "op-th", Op: domain.OpThreadCreate, EntityID: "chat-1",
			Payload: json.RawMessage(`{"kind":"chat","visibility":"private","participantIds":["test-user-2"]}`)},
		domain.Op{ID: "op-msg", Op: domain.OpMessageCreate, EntityID: "msg-1",
			Payload: json.RawMessage(`{"threadId":"chat-1","body":"mine"}`)},
	)

	_, _, err := ops.ApplyBatch(ctx, st, testfixture.WorkspaceID, other, domain.ActorUser, "web",
		[]domain.Op{{ID: "op-edit-other", Op: domain.OpMessageUpdate, EntityID: "msg-1", Payload: json.RawMessage(`{"body":"not yours"}`)}})
	if !errors.Is(err, ops.ErrForbidden) {
		t.Fatalf("editing someone else's message: err = %v", err)
	}

	apply(t, st, testfixture.DefaultUserID,
		domain.Op{ID: "op-edit-own", Op: domain.OpMessageUpdate, EntityID: "msg-1", Payload: json.RawMessage(`{"body":"edited"}`)})
	got, err := st.Snapshot(ctx, testfixture.WorkspaceID, testfixture.DefaultUserID)
	if err != nil {
		t.Fatal(err)
	}
	for _, m := range got.Messages {
		if m.ID == "msg-1" && m.Body != "edited" {
			t.Fatalf("body = %q", m.Body)
		}
	}
}
