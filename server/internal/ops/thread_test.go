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
	"github.com/frannpineroo/teamup/server/internal/testfixture"
)

// addMember creates a user and makes them a member of the fixture org and workspace.
func addMember(t *testing.T, st store.Store, id string) {
	t.Helper()
	ctx := context.Background()
	now := time.Now()
	if err := st.CreateUser(ctx, &domain.User{ID: id, Email: id + "@teamup.dev", Name: id, CreatedAt: now}); err != nil {
		t.Fatal(err)
	}
	if err := st.PutOrgMembership(ctx, &domain.OrgMembership{OrgID: testfixture.OrgID, UserID: id, Role: domain.RoleMember, CreatedAt: now}); err != nil {
		t.Fatal(err)
	}
	if err := st.PutWorkspaceMembership(ctx, &domain.WorkspaceMembership{WorkspaceID: testfixture.WorkspaceID, UserID: id, Role: domain.RoleMember, CreatedAt: now}); err != nil {
		t.Fatal(err)
	}
}

func op(id string, name domain.OpKind, entity, payload string) domain.Op {
	return domain.Op{ID: id, Op: name, EntityID: entity, Payload: json.RawMessage(payload)}
}

func applyAs(st store.Store, actor string, batch ...domain.Op) error {
	_, _, err := ops.ApplyBatch(context.Background(), st, testfixture.WorkspaceID, actor, domain.ActorUser, "web", batch)
	return err
}

// group creates "group-1" owned by the default user with user-2 in it.
func group(t *testing.T) store.Store {
	t.Helper()
	st := seeded(t)
	addMember(t, st, "user-2")
	addMember(t, st, "user-3")
	if err := applyAs(st, testfixture.DefaultUserID, op("op-g", domain.OpThreadCreate, "group-1",
		`{"kind":"chat","title":"Design","visibility":"private","participantIds":["user-2"]}`)); err != nil {
		t.Fatal(err)
	}
	return st
}

func TestParticipantAddRequiresWorkspaceMember(t *testing.T) {
	st := group(t)
	err := applyAs(st, testfixture.DefaultUserID, op("op-a", domain.OpThreadParticipantAdd, "group-1", `{"actorId":"stranger"}`))
	if !errors.Is(err, ops.ErrInvalid) {
		t.Fatalf("adding a non-member: err = %v", err)
	}
	err = applyAs(st, testfixture.DefaultUserID, op("op-b", domain.OpThreadParticipantAdd, "group-1", `{"actorId":"user-3","actorKind":"agent"}`))
	if !errors.Is(err, ops.ErrInvalid) {
		t.Fatalf("adding as agent: err = %v", err)
	}
	if err := applyAs(st, "user-2", op("op-c", domain.OpThreadParticipantAdd, "group-1", `{"actorId":"user-3"}`)); err != nil {
		t.Fatalf("any participant adds a workspace member: %v", err)
	}
}

func TestThreadCreateParticipantsMustBeMembers(t *testing.T) {
	st := seeded(t)
	err := applyAs(st, testfixture.DefaultUserID, op("op-g", domain.OpThreadCreate, "group-x",
		`{"kind":"chat","title":"X","visibility":"private","participantIds":["stranger"]}`))
	if !errors.Is(err, ops.ErrInvalid) {
		t.Fatalf("creating with a non-member: err = %v", err)
	}
}

func TestParticipantRemoveOnlyOwnerRemovesOthers(t *testing.T) {
	st := group(t)
	if err := applyAs(st, testfixture.DefaultUserID, op("op-add", domain.OpThreadParticipantAdd, "group-1", `{"actorId":"user-3"}`)); err != nil {
		t.Fatal(err)
	}
	err := applyAs(st, "user-2", op("op-r1", domain.OpThreadParticipantRemove, "group-1", `{"actorId":"user-3"}`))
	if !errors.Is(err, ops.ErrForbidden) {
		t.Fatalf("watcher removing someone else: err = %v", err)
	}
	if err := applyAs(st, "user-2", op("op-r2", domain.OpThreadParticipantRemove, "group-1", `{"actorId":"user-2"}`)); err != nil {
		t.Fatalf("leaving: %v", err)
	}
	if err := applyAs(st, testfixture.DefaultUserID, op("op-r3", domain.OpThreadParticipantRemove, "group-1", `{"actorId":"user-3"}`)); err != nil {
		t.Fatalf("owner removing: %v", err)
	}
}

func TestParticipantOpsRefusedOnGeneralAndDirect(t *testing.T) {
	st := seeded(t)
	addMember(t, st, "user-2")
	addMember(t, st, "user-3")
	if err := applyAs(st, testfixture.DefaultUserID,
		op("op-p", domain.OpThreadCreate, "project-1", `{"kind":"project","title":"General","visibility":"team"}`),
		op("op-d", domain.OpThreadCreate, "direct-1", `{"kind":"chat","visibility":"private","participantIds":["user-2"]}`),
	); err != nil {
		t.Fatal(err)
	}
	for _, thread := range []string{"project-1", "direct-1"} {
		err := applyAs(st, testfixture.DefaultUserID, op("op-add-"+thread, domain.OpThreadParticipantAdd, thread, `{"actorId":"user-3"}`))
		if !errors.Is(err, ops.ErrInvalid) {
			t.Fatalf("add on %s: err = %v", thread, err)
		}
		err = applyAs(st, testfixture.DefaultUserID, op("op-rm-"+thread, domain.OpThreadParticipantRemove, thread, `{"actorId":"`+testfixture.DefaultUserID+`"}`))
		if !errors.Is(err, ops.ErrInvalid) {
			t.Fatalf("remove on %s: err = %v", thread, err)
		}
	}
}

func TestThreadUpdateTitleRules(t *testing.T) {
	st := group(t)
	if err := applyAs(st, testfixture.DefaultUserID,
		op("op-d", domain.OpThreadCreate, "direct-1", `{"kind":"chat","visibility":"private","participantIds":["user-2"]}`)); err != nil {
		t.Fatal(err)
	}
	err := applyAs(st, testfixture.DefaultUserID, op("op-t1", domain.OpThreadUpdate, "direct-1", `{"title":"Now a group"}`))
	if !errors.Is(err, ops.ErrInvalid) {
		t.Fatalf("titling a direct chat: err = %v", err)
	}
	err = applyAs(st, "user-2", op("op-t2", domain.OpThreadUpdate, "group-1", `{"title":"   "}`))
	if !errors.Is(err, ops.ErrInvalid) {
		t.Fatalf("blank group title: err = %v", err)
	}
	if err := applyAs(st, "user-2", op("op-t3", domain.OpThreadUpdate, "group-1", `{"title":"Design team"}`)); err != nil {
		t.Fatalf("any participant renames: %v", err)
	}
}

func TestRemovedPersonReceivesTheirRemoval(t *testing.T) {
	st := group(t)
	applied, _ := apply(t, st, testfixture.DefaultUserID,
		op("op-kick", domain.OpThreadParticipantRemove, "group-1", `{"actorId":"user-2"}`),
		op("op-msg-after", domain.OpMessageCreate, "msg-after", `{"threadId":"group-1","body":"after"}`),
	)
	vis, err := ops.VisibleOps(context.Background(), st, testfixture.WorkspaceID, "user-2", applied)
	if err != nil {
		t.Fatal(err)
	}
	if len(vis) != 1 || vis[0].ID != "op-kick" {
		t.Fatalf("user-2 sees %+v, want only their removal", vis)
	}
	other, err := ops.VisibleOps(context.Background(), st, testfixture.WorkspaceID, "user-3", applied)
	if err != nil {
		t.Fatal(err)
	}
	if len(other) != 0 {
		t.Fatalf("an outsider sees %+v", other)
	}
}
