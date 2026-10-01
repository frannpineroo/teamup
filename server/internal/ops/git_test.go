package ops_test

import (
	"context"
	"encoding/json"
	"errors"
	"testing"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/ops"
	"github.com/frannpineroo/teamup/server/internal/store"
	"github.com/frannpineroo/teamup/server/internal/testfixture"
)

const sha = "0123456789abcdef0123456789abcdef01234567"

func pushOp(id, branch, payload string) domain.Op {
	return domain.Op{ID: id, Op: domain.OpGitPush, EntityID: branch, Payload: json.RawMessage(payload)}
}

func eventOf(t *testing.T, st store.Store, id string) domain.Event {
	t.Helper()
	snap, err := st.Snapshot(context.Background(), testfixture.WorkspaceID, testfixture.DefaultUserID)
	if err != nil {
		t.Fatal(err)
	}
	for _, ev := range snap.Events {
		if ev.ID == "ev_"+id {
			return ev
		}
	}
	t.Fatalf("no event for %s", id)
	return domain.Event{}
}

func TestGitPushEventTexts(t *testing.T) {
	cases := []struct{ payload, want string }{
		{`{"branch":"main","headSha":"` + sha + `","commits":1}`, "pushed 1 commit to main"},
		{`{"branch":"main","headSha":"` + sha + `","commits":3}`, "pushed 3 commits to main"},
		{`{"branch":"main","headSha":"` + sha + `","commits":0,"forced":true}`, "force-pushed to main"},
		{`{"branch":"main","headSha":"` + sha + `","commits":0,"newBranch":true}`, "published branch main"},
	}
	for i, c := range cases {
		st := seeded(t)
		id := "push_" + string(rune('a'+i))
		applied, _ := apply(t, st, testfixture.DefaultUserID, pushOp(id, "main", c.payload))
		if applied[0].EntityType != "branch" {
			t.Fatalf("entityType = %q", applied[0].EntityType)
		}
		ev := eventOf(t, st, id)
		if ev.Verb != "git.pushed" || ev.Text != c.want || ev.TaskID != nil {
			t.Fatalf("event = %+v, want %q", ev, c.want)
		}
		if ev.Payload["branch"] != "main" || ev.Payload["headSha"] != sha {
			t.Fatalf("payload = %v", ev.Payload)
		}
	}
}

func TestGitPushEventLinksTheOnlyTaskOnTheBranch(t *testing.T) {
	st := seeded(t)
	apply(t, st, testfixture.DefaultUserID,
		domain.Op{ID: "op-t1", Op: domain.OpTaskCreate, EntityID: "t-one", Payload: json.RawMessage(`{"title":"One","branch":"feat/one"}`)},
		domain.Op{ID: "op-t2", Op: domain.OpTaskCreate, EntityID: "t-two", Payload: json.RawMessage(`{"title":"Two","branch":"feat/two"}`)},
		domain.Op{ID: "op-t3", Op: domain.OpTaskCreate, EntityID: "t-three", Payload: json.RawMessage(`{"title":"Three","branch":"feat/two"}`)},
	)
	apply(t, st, testfixture.DefaultUserID,
		pushOp("push_one", "feat/one", `{"branch":"feat/one","headSha":"`+sha+`","commits":2}`),
		pushOp("push_two", "feat/two", `{"branch":"feat/two","headSha":"`+sha+`","commits":2}`),
		pushOp("push_none", "feat/none", `{"branch":"feat/none","headSha":"`+sha+`","commits":2}`),
	)
	if ev := eventOf(t, st, "push_one"); ev.TaskID == nil || *ev.TaskID != "t-one" {
		t.Fatalf("one task: %+v", ev.TaskID)
	}
	if ev := eventOf(t, st, "push_two"); ev.TaskID != nil {
		t.Fatalf("two tasks must not link: %v", *ev.TaskID)
	}
	if ev := eventOf(t, st, "push_none"); ev.TaskID != nil {
		t.Fatalf("no task must not link: %v", *ev.TaskID)
	}
}

func TestGitPushValidation(t *testing.T) {
	bad := []domain.Op{
		pushOp("p1", "main", `{"branch":"","headSha":"`+sha+`","commits":1}`),
		pushOp("p2", "main", `{"branch":"other","headSha":"`+sha+`","commits":1}`),
		pushOp("p3", "main", `{"branch":"main","headSha":"abc","commits":1}`),
		pushOp("p4", "main", `{"branch":"main","headSha":"`+sha[:39]+`G","commits":1}`),
		pushOp("p5", "main", `{"branch":"main","headSha":"`+sha+`","commits":-1}`),
	}
	for _, op := range bad {
		st := seeded(t)
		_, _, err := ops.ApplyBatch(context.Background(), st, testfixture.WorkspaceID, testfixture.DefaultUserID, domain.ActorUser, "web", []domain.Op{op})
		if !errors.Is(err, ops.ErrInvalid) {
			t.Fatalf("%s: err = %v, want invalid", op.ID, err)
		}
	}
	st := seeded(t)
	_, _, err := ops.ApplyBatch(context.Background(), st, testfixture.WorkspaceID, testfixture.DefaultUserID, domain.ActorAgent, "web",
		[]domain.Op{pushOp("p6", "main", `{"branch":"main","headSha":"`+sha+`","commits":1}`)})
	if err == nil {
		t.Fatal("an agent actor must never push")
	}
}
