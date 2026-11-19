package api

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/frannpineroo/teamup/server/internal/domain"
)

func TestAgentSummaryBodyIncludesPersistedRunMetadata(t *testing.T) {
	taskID := "task-42"
	run := &domain.AgentRun{ID: "run-1", Status: domain.RunPaused, TaskID: &taskID}
	generatedAt := time.Now().UTC()
	sum := domain.Summary{Scope: domain.SummaryScopeAgent, SubjectID: run.ID, Headline: "Waiting", GeneratedAt: &generatedAt}

	body := toAgentSummaryBody(sum, run)
	if body.AgentStatus == nil || *body.AgentStatus != domain.RunPaused || body.TaskID == nil || *body.TaskID != taskID {
		t.Fatalf("agent metadata = status %v, task %v", body.AgentStatus, body.TaskID)
	}
	wire, err := json.Marshal(body)
	if err != nil {
		t.Fatal(err)
	}
	var fields map[string]any
	if err := json.Unmarshal(wire, &fields); err != nil {
		t.Fatal(err)
	}
	if fields["agentStatus"] != "paused" || fields["taskId"] != taskID || fields["headline"] != "Waiting" {
		t.Fatalf("agent response JSON = %s", wire)
	}
}
