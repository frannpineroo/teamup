package ops_test

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"testing"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/ops"
	"github.com/frannpineroo/teamup/server/internal/store"
	"github.com/frannpineroo/teamup/server/internal/testfixture"
)

const owner = testfixture.DefaultUserID

// role is actorID's role in threadID, or "" when they are not in it.
func role(t *testing.T, st store.Store, threadID, actorID string) domain.ThreadRole {
	t.Helper()
	var got domain.ThreadRole
	err := st.Apply(context.Background(), testfixture.WorkspaceID, func(ctx context.Context, tx store.Tx) error {
		p, err := tx.GetThreadParticipant(ctx, threadID, actorID)
		if errors.Is(err, store.ErrNotFound) {
			return nil
		}
		if err != nil {
			return err
		}
		got = p.Role
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return got
}

func threadExists(t *testing.T, st store.Store, threadID string) bool {
	t.Helper()
	found := false
	err := st.Apply(context.Background(), testfixture.WorkspaceID, func(ctx context.Context, tx store.Tx) error {
		_, err := tx.GetThread(ctx, threadID)
		if errors.Is(err, store.ErrNotFound) {
			return nil
		}
		found = err == nil
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	return found
}

type removed struct {
	NewOwnerID string `json:"newOwnerId"`
	Deleted    bool   `json:"deleted"`
}

func payloadOf[T any](t *testing.T, op domain.Op) T {
	t.Helper()
	var v T
	if err := json.Unmarshal(op.Payload, &v); err != nil {
		t.Fatal(err)
	}
	return v
}

func TestParticipantAddCannotGrantOwner(t *testing.T) {
	st := group(t)
	apply(t, st, "user-2", op("op-1", domain.OpThreadParticipantAdd, "group-1", `{"actorId":"user-3","actorKind":"user","role":"owner"}`))
	apply(t, st, "user-2", op("op-2", domain.OpThreadParticipantAdd, "group-1", `{"actorId":"user-2","actorKind":"user","role":"owner"}`))
	if r := role(t, st, "group-1", "user-3"); r != domain.ThreadRoleWatcher {
		t.Fatalf("user-3 role = %q", r)
	}
	if r := role(t, st, "group-1", "user-2"); r != domain.ThreadRoleWatcher {
		t.Fatalf("user-2 role = %q", r)
	}
	// Re-adding the owner does not demote them.
	apply(t, st, "user-2", op("op-3", domain.OpThreadParticipantAdd, "group-1", `{"actorId":"`+owner+`","actorKind":"user"}`))
	if r := role(t, st, "group-1", owner); r != domain.ThreadRoleOwner {
		t.Fatalf("owner demoted to %q", r)
	}
}

func TestTransfer(t *testing.T) {
	st := group(t)
	if err := applyAs(st, "user-2", op("op-1", domain.OpThreadTransfer, "group-1", `{"actorId":"user-2"}`)); !errors.Is(err, ops.ErrForbidden) {
		t.Fatalf("non-owner transfer: %v", err)
	}
	if err := applyAs(st, owner, op("op-2", domain.OpThreadTransfer, "group-1", `{"actorId":"user-3"}`)); !errors.Is(err, ops.ErrInvalid) {
		t.Fatalf("transfer to non-participant: %v", err)
	}
	if err := applyAs(st, owner, op("op-3", domain.OpThreadTransfer, "group-1", `{"actorId":"`+owner+`"}`)); !errors.Is(err, ops.ErrInvalid) {
		t.Fatalf("transfer to self: %v", err)
	}
	general := domain.GeneralThreadID(testfixture.WorkspaceID)
	if err := applyAs(st, owner, op("op-4", domain.OpThreadTransfer, general, `{"actorId":"user-2"}`)); !errors.Is(err, ops.ErrInvalid) {
		t.Fatalf("transfer General: %v", err)
	}
	apply(t, st, owner, op("op-5", domain.OpThreadTransfer, "group-1", `{"actorId":"user-2"}`))
	if role(t, st, "group-1", "user-2") != domain.ThreadRoleOwner || role(t, st, "group-1", owner) != domain.ThreadRoleWatcher {
		t.Fatal("roles not swapped")
	}
}

func TestDeleteGroup(t *testing.T) {
	st := group(t)
	if err := applyAs(st, "user-2", op("op-1", domain.OpThreadDelete, "group-1", `{}`)); !errors.Is(err, ops.ErrForbidden) {
		t.Fatalf("non-owner delete: %v", err)
	}
	general := domain.GeneralThreadID(testfixture.WorkspaceID)
	if err := applyAs(st, owner, op("op-2", domain.OpThreadDelete, general, `{}`)); !errors.Is(err, ops.ErrInvalid) {
		t.Fatalf("delete General: %v", err)
	}
	applied, _ := apply(t, st, owner, op("op-3", domain.OpThreadDelete, "group-1", `{}`))
	p := payloadOf[struct {
		ParticipantIDs []string `json:"participantIds"`
	}](t, applied[0])
	if !slices.Equal(p.ParticipantIDs, []string{owner, "user-2"}) {
		t.Fatalf("participantIds = %v", p.ParticipantIDs)
	}
	if threadExists(t, st, "group-1") {
		t.Fatal("group still exists")
	}
	// The thread is gone, yet its former participants still receive the op; others do not.
	if vis, _ := ops.VisibleOps(context.Background(), st, testfixture.WorkspaceID, "user-2", applied); len(vis) != 1 {
		t.Fatalf("user-2 sees %d ops", len(vis))
	}
	if vis, _ := ops.VisibleOps(context.Background(), st, testfixture.WorkspaceID, "user-3", applied); len(vis) != 0 {
		t.Fatalf("user-3 sees %d ops", len(vis))
	}
}

func TestOwnerLeavingHandsOverOrDeletes(t *testing.T) {
	st := group(t)
	apply(t, st, owner, op("op-1", domain.OpThreadParticipantAdd, "group-1", `{"actorId":"user-3","actorKind":"user"}`))
	applied, _ := apply(t, st, owner, op("op-2", domain.OpThreadParticipantRemove, "group-1", `{"actorId":"`+owner+`"}`))
	if p := payloadOf[removed](t, applied[0]); p.NewOwnerID != "user-2" || p.Deleted {
		t.Fatalf("hand-over payload = %+v", p)
	}
	if role(t, st, "group-1", "user-2") != domain.ThreadRoleOwner {
		t.Fatal("user-2 is not owner")
	}
	// A watcher leaving hands nothing over.
	applied, _ = apply(t, st, "user-3", op("op-3", domain.OpThreadParticipantRemove, "group-1", `{"actorId":"user-3"}`))
	if p := payloadOf[removed](t, applied[0]); p.NewOwnerID != "" || p.Deleted {
		t.Fatalf("watcher leaving payload = %+v", p)
	}
	applied, _ = apply(t, st, "user-2", op("op-4", domain.OpThreadParticipantRemove, "group-1", `{"actorId":"user-2"}`))
	if p := payloadOf[removed](t, applied[0]); !p.Deleted || threadExists(t, st, "group-1") {
		t.Fatalf("last one out: payload %+v", p)
	}
}

func TestRemoveMemberLeavesGroupsWithHandOver(t *testing.T) {
	st := group(t) // group-1: owner owns, user-2 inside
	if err := applyAs(st, "user-2", op("op-g2", domain.OpThreadCreate, "group-2",
		`{"kind":"chat","title":"Ops","visibility":"private","participantIds":["`+owner+`"]}`)); err != nil {
		t.Fatal(err)
	}
	applied, err := ops.RemoveMember(context.Background(), st, testfixture.WorkspaceID, owner, "user-2")
	if err != nil {
		t.Fatal(err)
	}
	if len(applied) != 2 {
		t.Fatalf("ops = %d, want one per group", len(applied))
	}
	for _, o := range applied {
		if o.Op != domain.OpThreadParticipantRemove || o.ActorID != owner || o.Seq == 0 {
			t.Fatalf("op = %+v", o)
		}
	}
	if role(t, st, "group-2", owner) != domain.ThreadRoleOwner {
		t.Fatal("group-2 lost its owner")
	}
	if role(t, st, "group-1", "user-2") != "" {
		t.Fatal("user-2 still in group-1")
	}
	if _, err := st.GetWorkspaceMembership(context.Background(), testfixture.WorkspaceID, "user-2"); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("membership: %v", err)
	}
}

func TestTransferAndDeleteOnlyOnGroups(t *testing.T) {
	st := seeded(t)
	addMember(t, st, "user-2")
	apply(t, st, owner, op("op-t", domain.OpThreadCreate, "task-thread", `{"kind":"task","subjectId":"task-9","visibility":"team","participantIds":["user-2"]}`))
	if err := applyAs(st, owner, op("op-1", domain.OpThreadDelete, "task-thread", `{}`)); !errors.Is(err, ops.ErrInvalid) {
		t.Fatalf("delete a task thread: %v", err)
	}
	if err := applyAs(st, owner, op("op-2", domain.OpThreadTransfer, "task-thread", `{"actorId":"user-2"}`)); !errors.Is(err, ops.ErrInvalid) {
		t.Fatalf("transfer a task thread: %v", err)
	}
	// Leaving a task thread just leaves it: no hand-over, no deletion.
	apply(t, st, "user-2", op("op-3", domain.OpThreadParticipantRemove, "task-thread", `{"actorId":"user-2"}`))
	applied, _ := apply(t, st, owner, op("op-4", domain.OpThreadParticipantRemove, "task-thread", `{"actorId":"`+owner+`"}`))
	if p := payloadOf[removed](t, applied[0]); p.Deleted || p.NewOwnerID != "" || !threadExists(t, st, "task-thread") {
		t.Fatalf("leaving a task thread: payload %+v, exists %v", p, threadExists(t, st, "task-thread"))
	}
}
