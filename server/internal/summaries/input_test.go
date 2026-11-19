package summaries

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/store"
)

func TestInputExcludesPatchUnlessSendCode(t *testing.T) {
	for _, sendCode := range []bool{false, true} {
		e := newEnv(t, sendCode)
		e.run("run1", domain.RunRunning, "feat/a", e.now)
		e.op(domain.OpAgentRunUpdate, "run1", map[string]any{"status": "running", "patch": "SECRETPATCH diff --git"})
		e.regen(agentKey("run1"))
		raw := string(e.prov.last(t).Input)
		if strings.Contains(raw, "SECRETPATCH") != sendCode {
			t.Fatalf("sendCode=%v input=%s", sendCode, raw)
		}
	}
}

func TestInputTrimsPatch(t *testing.T) {
	e := newEnv(t, true)
	e.run("run1", domain.RunRunning, "feat/a", e.now)
	e.op(domain.OpAgentRunUpdate, "run1", map[string]any{"status": "running", "patch": strings.Repeat("x", 30*1024)})
	e.regen(agentKey("run1"))
	if n := strings.Count(string(e.prov.last(t).Input), "x"); n > maxPatchBytes+10 {
		t.Fatalf("patch not trimmed: %d", n)
	}
}

func TestAffectedKeys(t *testing.T) {
	f := &store.SummaryFacts{
		Tasks:          []domain.Task{{ID: "t1", Branch: domain.Ptr("feat/a")}, {ID: "t2"}},
		ChecklistItems: []domain.ChecklistItem{{ID: "c1", TaskID: "t1"}},
		TaskThreads:    []domain.Thread{{ID: "th1", Kind: domain.ThreadTask, SubjectID: domain.Ptr("t1")}},
		TaskMessages:   []domain.Message{{ID: "m1", ThreadID: "th1"}},
		PullRequests:   []domain.PullRequest{{ID: "pr1", Branch: "feat/b"}},
	}
	runs := []domain.AgentRun{{ID: "run1", Branch: domain.Ptr("feat/c")}}
	op := func(kind domain.OpKind, id, payload string) domain.Op {
		return domain.Op{Op: kind, EntityID: id, Payload: json.RawMessage(payload)}
	}
	cases := []struct {
		op   domain.Op
		want string
	}{
		{op(domain.OpAgentRunUpdate, "run1", `{"status":"paused"}`), "[{agent run1} {branch feat/c}]"},
		{op(domain.OpAgentRunStart, "run2", `{"cli":"codex","branch":"feat/d"}`), "[{agent run2} {branch feat/d}]"},
		{op(domain.OpTaskUpdate, "t1", `{"title":"x"}`), "[{branch feat/a}]"},
		{op(domain.OpTaskUpdate, "t2", `{"title":"x"}`), "[]"},
		{op(domain.OpChecklistUpdate, "c1", `{"done":true}`), "[{branch feat/a}]"},
		{op(domain.OpMessageUpdate, "m1", `{"body":"x"}`), "[{branch feat/a}]"},
		{op(domain.OpMessageCreate, "m2", `{"threadId":"th1","body":"x"}`), "[{branch feat/a}]"},
		{op(domain.OpReviewDecide, "rd1", `{"prId":"pr1"}`), "[{branch feat/b}]"},
		{op(domain.OpPrUpdate, "pr1", `{"state":"merged"}`), "[{branch feat/b}]"},
		{op(domain.OpGitPush, "feat/e", `{"branch":"feat/e"}`), "[{branch feat/e}]"},
		{op(domain.OpLabelCreate, "l1", `{"name":"x"}`), "[]"},
		{op(domain.OpThreadRead, "th1", `{}`), "[]"},
	}
	for _, c := range cases {
		got := fmt.Sprint(AffectedKeys(f, runs, []domain.Op{c.op}))
		if got != c.want {
			t.Errorf("%s %s: got %s, want %s", c.op.Op, c.op.EntityID, got, c.want)
		}
	}
	// A task gaining a branch marks it, and a checklist item added earlier in the batch resolves.
	got := AffectedKeys(f, runs, []domain.Op{
		op(domain.OpTaskUpdate, "t2", `{"branch":"feat/x"}`),
		op(domain.OpChecklistAdd, "c9", `{"taskId":"t2","text":"x"}`),
		op(domain.OpChecklistRemove, "c9", `{}`),
	})
	if fmt.Sprint(got) != "[{branch feat/x}]" {
		t.Fatalf("batch = %v", got)
	}
}
