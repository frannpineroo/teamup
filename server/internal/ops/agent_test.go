package ops_test

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/ops"
	"github.com/frannpineroo/teamup/server/internal/store"
	"github.com/frannpineroo/teamup/server/internal/testfixture"
)

func runOf(t *testing.T, st store.Store, id string) *domain.AgentRun {
	t.Helper()
	runs, err := st.ListAgentRuns(context.Background(), testfixture.WorkspaceID)
	if err != nil {
		t.Fatal(err)
	}
	for i := range runs {
		if runs[i].ID == id {
			return &runs[i]
		}
	}
	t.Fatalf("no agent run %s", id)
	return nil
}

func TestAgentRunStartWithCLI(t *testing.T) {
	st := withTask(t)
	apply(t, st, owner, op("op-r", domain.OpAgentRunStart, "run-1",
		`{"cli":"claude","taskId":"t1","branch":"feat/a"}`))
	r := runOf(t, st, "run-1")
	if r.Status != domain.RunRunning || r.AgentID != nil || domain.Deref(r.CLI) != "claude" ||
		domain.Deref(r.Branch) != "feat/a" || domain.Deref(r.StartedBy) != owner || domain.Deref(r.TaskID) != "t1" {
		t.Fatalf("run = %+v", r)
	}
	ev := eventOf(t, st, "op-r")
	if ev.ActorID != owner || ev.ActorKind != domain.ActorUser {
		t.Fatalf("event actor = %s/%s", ev.ActorID, ev.ActorKind)
	}
}

func TestAgentRunStartNeedsAgentOrCLI(t *testing.T) {
	st := withTask(t)
	err := applyAs(st, owner, op("op-r", domain.OpAgentRunStart, "run-1", `{"taskId":"t1"}`))
	if !errors.Is(err, ops.ErrInvalid) {
		t.Fatalf("err = %v", err)
	}
}

func TestAgentRunStartUnknownTask(t *testing.T) {
	st := withTask(t)
	err := applyAs(st, owner, op("op-r", domain.OpAgentRunStart, "run-1", `{"cli":"claude","taskId":"nope"}`))
	if !errors.Is(err, ops.ErrInvalid) {
		t.Fatalf("err = %v", err)
	}
}

func TestAgentRunUpdateDiffstat(t *testing.T) {
	st := withTask(t)
	apply(t, st, owner, op("op-r", domain.OpAgentRunStart, "run-1", `{"cli":"claude"}`))
	var sb strings.Builder
	for i := 0; i < 250; i++ {
		if i > 0 {
			sb.WriteString(",")
		}
		fmt.Fprintf(&sb, `{"path":"f%d.go","additions":%d,"deletions":1}`, i, i)
	}
	before := time.Now().Add(-time.Second)
	apply(t, st, owner, op("op-u", domain.OpAgentRunUpdate, "run-1",
		`{"status":"succeeded","diffstat":[`+sb.String()+`]}`))
	r := runOf(t, st, "run-1")
	if len(r.Diffstat) != 200 || r.Diffstat[0].Path != "f0.go" || r.Diffstat[199].Path != "f199.go" || r.Diffstat[5].Additions != 5 {
		t.Fatalf("diffstat len = %d", len(r.Diffstat))
	}
	if r.Status != domain.RunSucceeded || r.FinishedAt == nil || r.LastActivityAt == nil || r.LastActivityAt.Before(before) {
		t.Fatalf("run = %+v", r)
	}
	if domain.Deref(r.CLI) != "claude" || domain.Deref(r.StartedBy) != owner {
		t.Fatalf("start fields lost: %+v", r)
	}
	// An update without diffstat keeps the stored one.
	apply(t, st, owner, op("op-u2", domain.OpAgentRunUpdate, "run-1", `{"status":"succeeded"}`))
	if r := runOf(t, st, "run-1"); len(r.Diffstat) != 200 {
		t.Fatalf("diffstat cleared: %d", len(r.Diffstat))
	}
}

// Pins store-level workspace isolation of GetAgentRun: a run of another workspace is unknown here.
func TestAgentRunUpdateOtherWorkspace(t *testing.T) {
	st := withTask(t)
	ctx := context.Background()
	n := time.Now()
	if err := st.CreateWorkspace(ctx, &domain.Workspace{ID: "w-other", OrgID: testfixture.OrgID, Name: "other",
		DefaultBranch: "main", CreatedAt: n, UpdatedAt: n}); err != nil {
		t.Fatal(err)
	}
	if err := st.Apply(ctx, "w-other", func(ctx context.Context, tx store.Tx) error {
		return tx.PutAgentRun(ctx, &domain.AgentRun{ID: "run-x", WorkspaceID: "w-other", Status: domain.RunRunning,
			CLI: domain.Ptr("claude"), CreatedAt: n, UpdatedAt: n})
	}); err != nil {
		t.Fatal(err)
	}
	err := applyAs(st, owner, op("op-u", domain.OpAgentRunUpdate, "run-x", `{"status":"failed"}`))
	if !errors.Is(err, ops.ErrInvalid) {
		t.Fatalf("err = %v", err)
	}
	runs, _ := st.ListAgentRuns(ctx, "w-other")
	if len(runs) != 1 || runs[0].Status != domain.RunRunning {
		t.Fatalf("other workspace run changed: %+v", runs)
	}
}

func TestAgentRunUpdatePatchNotStored(t *testing.T) {
	st := withTask(t)
	apply(t, st, owner, op("op-r", domain.OpAgentRunStart, "run-1", `{"cli":"codex"}`))
	apply(t, st, owner, op("op-u", domain.OpAgentRunUpdate, "run-1",
		`{"status":"running","patch":"diff --git a/x b/x\n+secret"}`))
	r := runOf(t, st, "run-1")
	if strings.Contains(fmt.Sprintf("%+v", r), "secret") {
		t.Fatalf("patch leaked into run: %+v", r)
	}
	if r.LastActivityAt == nil {
		t.Fatal("last activity not set")
	}
}
