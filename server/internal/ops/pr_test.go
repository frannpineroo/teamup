package ops_test

import (
	"errors"
	"strings"
	"testing"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/ops"
	"github.com/frannpineroo/teamup/server/internal/store"
)

var sha2 = strings.Repeat("b", 40)

// withTask seeds a store with task "t1" (branch feat/a) and member user-2.
func withTask(t *testing.T) store.Store {
	t.Helper()
	st := seeded(t)
	addMember(t, st, "user-2")
	apply(t, st, owner, op("op-t1", domain.OpTaskCreate, "t1", `{"title":"Login","branch":"feat/a"}`))
	return st
}

func openPR(id, entity string) domain.Op {
	return op(id, domain.OpPrCreate, entity, `{"taskId":"t1","title":" Login ","branch":"feat/a","base":"main","headSha":"`+sha+`"}`)
}

func prOf(t *testing.T, st store.Store, id string) domain.PullRequest {
	t.Helper()
	for _, pr := range snapshot(t, st).PullRequests {
		if pr.ID == id {
			return pr
		}
	}
	t.Fatalf("no pull request %s", id)
	return domain.PullRequest{}
}

func TestPrCreate(t *testing.T) {
	st := withTask(t)
	applied, _ := apply(t, st, owner, openPR("op-pr", "pr-1"))
	if applied[0].EntityType != "pullRequest" {
		t.Fatalf("entityType = %q", applied[0].EntityType)
	}
	pr := prOf(t, st, "pr-1")
	if pr.Number != 1 || pr.Title != "Login" || pr.State != domain.PrOpen || pr.AuthorID != owner ||
		pr.Branch != "feat/a" || pr.Base != "main" || pr.HeadSha != sha || pr.TaskID == nil || *pr.TaskID != "t1" {
		t.Fatalf("pr = %+v", pr)
	}
	ev := eventOf(t, st, "op-pr")
	if ev.Verb != "pr.opened" || ev.Text != "opened PR #1 “Login”" || ev.TaskID == nil || *ev.TaskID != "t1" {
		t.Fatalf("event = %+v", ev)
	}
	apply(t, st, owner, op("op-t2", domain.OpTaskCreate, "t2", `{"title":"Other"}`),
		op("op-pr2", domain.OpPrCreate, "pr-2", `{"taskId":"t2","title":"Other","branch":"feat/b","base":"main","headSha":"`+sha+`","draft":true}`))
	if pr2 := prOf(t, st, "pr-2"); pr2.Number != 2 || pr2.State != domain.PrDraft {
		t.Fatalf("pr2 = %+v", pr2)
	}
}

func TestPrCreateRejects(t *testing.T) {
	st := withTask(t)
	apply(t, st, owner, openPR("op-pr", "pr-1"))
	bad := map[string]string{
		"second open PR": `{"taskId":"t1","title":"x","branch":"feat/a","base":"main","headSha":"` + sha + `"}`,
		"unknown task":   `{"taskId":"nope","title":"x","branch":"feat/a","base":"main","headSha":"` + sha + `"}`,
		"blank title":    `{"taskId":"t1","title":"  ","branch":"feat/a","base":"main","headSha":"` + sha + `"}`,
		"long title":     `{"taskId":"t1","title":"` + strings.Repeat("x", 201) + `","branch":"feat/a","base":"main","headSha":"` + sha + `"}`,
		"same branches":  `{"taskId":"t1","title":"x","branch":"main","base":"main","headSha":"` + sha + `"}`,
		"bad sha":        `{"taskId":"t1","title":"x","branch":"feat/a","base":"main","headSha":"abc"}`,
	}
	i := 0
	for name, payload := range bad {
		i++
		err := applyAs(st, owner, op("op-bad-"+string(rune('a'+i)), domain.OpPrCreate, "pr-x"+string(rune('a'+i)), payload))
		if !errors.Is(err, ops.ErrInvalid) {
			t.Fatalf("%s: err = %v", name, err)
		}
	}
	if err := applyAs(st, owner, openPR("op-dup-id", "pr-1")); !errors.Is(err, ops.ErrInvalid) {
		t.Fatalf("entityId in use: err = %v", err)
	}
}

func TestPrUpdatePermissionsAndTransitions(t *testing.T) {
	st := withTask(t)
	apply(t, st, "user-2", openPR("op-pr", "pr-1")) // user-2 is the author
	// A member who is not the author cannot rename, draft or close.
	addMember(t, st, "user-3")
	for i, payload := range []string{`{"title":"x"}`, `{"state":"draft"}`, `{"state":"closed"}`} {
		if err := applyAs(st, "user-3", op("op-u3-"+string(rune('a'+i)), domain.OpPrUpdate, "pr-1", payload)); !errors.Is(err, ops.ErrForbidden) {
			t.Fatalf("%s by a member: err = %v", payload, err)
		}
	}
	// The author can; so can a project admin (the fixture user owns the project).
	apply(t, st, "user-2", op("op-draft", domain.OpPrUpdate, "pr-1", `{"state":"draft"}`))
	apply(t, st, owner, op("op-title", domain.OpPrUpdate, "pr-1", `{"title":"Login v2"}`))
	if pr := prOf(t, st, "pr-1"); pr.State != domain.PrDraft || pr.Title != "Login v2" {
		t.Fatalf("pr = %+v", pr)
	}
	// Anyone who can write marks it merged; then nothing changes it.
	apply(t, st, "user-3", op("op-merged", domain.OpPrUpdate, "pr-1", `{"state":"merged"}`))
	if ev := eventOf(t, st, "op-merged"); ev.Verb != "pr.merged" || ev.Text != "merged PR #1 “Login v2”" {
		t.Fatalf("event = %+v", ev)
	}
	if err := applyAs(st, "user-2", op("op-reopen", domain.OpPrUpdate, "pr-1", `{"state":"open"}`)); !errors.Is(err, ops.ErrInvalid) {
		t.Fatalf("reopen merged: err = %v", err)
	}
	if err := applyAs(st, owner, op("op-bad-state", domain.OpPrUpdate, "pr-1", `{"state":"weird"}`)); !errors.Is(err, ops.ErrInvalid) {
		t.Fatalf("bad state: err = %v", err)
	}
	// A new PR for the task is allowed once the old one is no longer open.
	apply(t, st, "user-2", openPR("op-pr2", "pr-2"))
}

func TestPrMergeDetectionIsIdempotent(t *testing.T) {
	st := withTask(t)
	apply(t, st, owner, openPR("op-pr", "pr-1"))
	batch := []domain.Op{
		op("pr-merged-pr-1", domain.OpPrUpdate, "pr-1", `{"state":"merged"}`),
		op("pr-merged-pr-1-task", domain.OpTaskUpdate, "t1", `{"status":"completed"}`),
	}
	apply(t, st, owner, batch...)
	applied, _ := apply(t, st, "user-2", batch...) // the other desktop
	if len(applied) != 2 || applied[0].ActorID != owner {
		t.Fatalf("replay = %+v", applied)
	}
	n := 0
	for _, ev := range snapshot(t, st).Events {
		if ev.Verb == "pr.merged" {
			n++
		}
	}
	if n != 1 {
		t.Fatalf("pr.merged events = %d", n)
	}
}

func TestReviewDecide(t *testing.T) {
	st := withTask(t)
	apply(t, st, owner, openPR("op-pr", "pr-1"))
	if err := applyAs(st, owner, op("op-self", domain.OpReviewDecide, "rd-0", `{"prId":"pr-1","commitSha":"`+sha+`","decision":"accepted"}`)); !errors.Is(err, ops.ErrForbidden) {
		t.Fatalf("author reviews own PR: err = %v", err)
	}
	if err := applyAs(st, "user-2", op("op-nonote", domain.OpReviewDecide, "rd-0", `{"prId":"pr-1","commitSha":"`+sha+`","decision":"rejected","note":"  "}`)); !errors.Is(err, ops.ErrInvalid) {
		t.Fatalf("rejected without note: err = %v", err)
	}
	if err := applyAs(st, "user-2", op("op-badsha", domain.OpReviewDecide, "rd-0", `{"prId":"pr-1","commitSha":"abc","decision":"accepted"}`)); !errors.Is(err, ops.ErrInvalid) {
		t.Fatalf("bad sha: err = %v", err)
	}
	apply(t, st, "user-2", op("op-rej", domain.OpReviewDecide, "rd-1", `{"prId":"pr-1","commitSha":"`+sha+`","decision":"rejected","note":" fix the check "}`))
	ev := eventOf(t, st, "op-rej")
	if ev.Verb != "pr.reviewed" || ev.Text != "requested changes on PR #1" || ev.TaskID == nil || *ev.TaskID != "t1" {
		t.Fatalf("event = %+v", ev)
	}
	var got *domain.ReviewDecision
	for _, d := range snapshot(t, st).ReviewDecisions {
		if d.ID == "rd-1" {
			got = &d
		}
	}
	if got == nil || got.PrID == nil || *got.PrID != "pr-1" || got.Note == nil || *got.Note != "fix the check" || got.FilePath != nil {
		t.Fatalf("decision = %+v", got)
	}
	apply(t, st, "user-2", op("op-acc", domain.OpReviewDecide, "rd-2", `{"prId":"pr-1","commitSha":"`+sha+`","decision":"accepted"}`))
	if ev := eventOf(t, st, "op-acc"); ev.Text != "approved PR #1" {
		t.Fatalf("event = %+v", ev)
	}
	apply(t, st, owner, op("op-draft", domain.OpPrUpdate, "pr-1", `{"state":"draft"}`))
	if err := applyAs(st, "user-2", op("op-on-draft", domain.OpReviewDecide, "rd-3", `{"prId":"pr-1","commitSha":"`+sha+`","decision":"accepted"}`)); !errors.Is(err, ops.ErrInvalid) {
		t.Fatalf("review a draft: err = %v", err)
	}
}

func TestAnchoredMessages(t *testing.T) {
	st := withTask(t)
	thread := op("op-th", domain.OpThreadCreate, "thread-task-t1", `{"kind":"task","subjectId":"t1","visibility":"team"}`)
	anchored := func(id, anchor string) domain.Op {
		return op(id, domain.OpMessageCreate, "m-"+id, `{"threadId":"thread-task-t1","body":"why?","anchor":`+anchor+`}`)
	}
	good := `{"filePath":"src/a.go","line":12,"side":"new","commitSha":"` + sha + `"}`
	apply(t, st, owner, thread)
	if err := applyAs(st, owner, anchored("op-nopr", good)); !errors.Is(err, ops.ErrInvalid) {
		t.Fatalf("anchor without a PR: err = %v", err)
	}
	apply(t, st, owner, openPR("op-pr", "pr-1"))
	for i, a := range []string{
		`{"filePath":"","line":12,"side":"new","commitSha":"` + sha + `"}`,
		`{"filePath":"a","line":0,"side":"new","commitSha":"` + sha + `"}`,
		`{"filePath":"a","line":1,"side":"left","commitSha":"` + sha + `"}`,
		`{"filePath":"a","line":1,"side":"old","commitSha":"x"}`,
	} {
		if err := applyAs(st, owner, anchored("op-bad"+string(rune('a'+i)), a)); !errors.Is(err, ops.ErrInvalid) {
			t.Fatalf("anchor %s: err = %v", a, err)
		}
	}
	apply(t, st, "user-2", anchored("op-ok", good))
	var msg *domain.Message
	for _, m := range snapshot(t, st).Messages {
		if m.ID == "m-op-ok" {
			msg = &m
		}
	}
	if msg == nil || msg.Anchor == nil || msg.Anchor.Line != 12 || msg.Anchor.Side != "new" {
		t.Fatalf("message = %+v", msg)
	}
	// Anchors are only for task threads.
	apply(t, st, owner, op("op-chat", domain.OpThreadCreate, "chat-1", `{"kind":"chat","visibility":"private","participantIds":["user-2"]}`))
	if err := applyAs(st, owner, op("op-chat-a", domain.OpMessageCreate, "m-chat", `{"threadId":"chat-1","body":"x","anchor":`+good+`}`)); !errors.Is(err, ops.ErrInvalid) {
		t.Fatalf("anchor in a chat: err = %v", err)
	}
}

func TestGitPushMovesTheOpenPrHead(t *testing.T) {
	st := withTask(t)
	apply(t, st, owner, openPR("op-pr", "pr-1"))
	apply(t, st, owner, pushOp("push-1", "feat/a", `{"branch":"feat/a","headSha":"`+sha2+`","commits":1}`))
	if pr := prOf(t, st, "pr-1"); pr.HeadSha != sha2 {
		t.Fatalf("head = %s", pr.HeadSha)
	}
	apply(t, st, owner, op("op-close", domain.OpPrUpdate, "pr-1", `{"state":"closed"}`))
	apply(t, st, owner, pushOp("push-2", "feat/a", `{"branch":"feat/a","headSha":"`+sha+`","commits":1}`))
	if pr := prOf(t, st, "pr-1"); pr.HeadSha != sha2 {
		t.Fatalf("closed PR moved: %s", pr.HeadSha)
	}
	if ev := eventOf(t, st, "op-close"); ev.Verb != "pr.closed" || ev.Text != "closed PR #1 “Login”" {
		t.Fatalf("event = %+v", ev)
	}
}
