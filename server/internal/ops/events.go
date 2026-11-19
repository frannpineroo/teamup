package ops

import (
	"context"
	"fmt"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/store"
)

func deriveEvent(ctx context.Context, tx store.Tx, workspaceID string, op domain.Op) (*domain.Event, error) {
	base := &domain.Event{
		ID:          "ev_" + op.ID,
		WorkspaceID: workspaceID,
		ActorID:     op.ActorID,
		ActorKind:   op.ActorKind,
		Payload:     map[string]any{},
		CreatedAt:   op.At,
	}
	switch op.Op {
	case domain.OpTaskCreate:
		var p taskCreatePayload
		if err := decode(op, &p); err != nil {
			return nil, err
		}
		base.Verb = string(op.Op)
		base.Text = fmt.Sprintf("created “%s”", p.Title)
		base.TaskID = domain.Ptr(op.EntityID)
		return base, nil
	case domain.OpTaskUpdate:
		var p taskUpdatePayload
		if err := decode(op, &p); err != nil {
			return nil, err
		}
		task, err := tx.GetTask(ctx, op.EntityID)
		if err != nil {
			return nil, err
		}
		title := task.Title
		if p.Status != nil {
			base.Verb = string(op.Op)
			base.Text = fmt.Sprintf("moved “%s” to %s", title, statusLabel(*p.Status))
			base.TaskID = domain.Ptr(op.EntityID)
			return base, nil
		}
		if p.Title != nil {
			base.Verb = string(op.Op)
			base.Text = fmt.Sprintf("renamed a task to “%s”", *p.Title)
			base.TaskID = domain.Ptr(op.EntityID)
			return base, nil
		}
		return nil, nil
	case domain.OpTaskAssign:
		var p assignPayload
		if err := decode(op, &p); err != nil {
			return nil, err
		}
		name, err := tx.ActorName(ctx, p.ActorID, p.ActorKind)
		if err != nil || name == "" {
			name = p.ActorID
		}
		task, err := tx.GetTask(ctx, op.EntityID)
		if err != nil {
			return nil, err
		}
		base.Verb = string(op.Op)
		base.Text = fmt.Sprintf("assigned %s to “%s”", name, task.Title)
		base.TaskID = domain.Ptr(op.EntityID)
		return base, nil
	case domain.OpPrCreate:
		pr, err := tx.GetPullRequest(ctx, op.EntityID)
		if err != nil {
			return nil, err
		}
		base.Verb = "pr.opened"
		base.Text = fmt.Sprintf("opened PR #%d “%s”", pr.Number, pr.Title)
		base.TaskID = pr.TaskID
		return base, nil
	case domain.OpPrUpdate:
		var p prUpdatePayload
		if err := decode(op, &p); err != nil {
			return nil, err
		}
		if p.State == nil || (*p.State != domain.PrMerged && *p.State != domain.PrClosed) {
			return nil, nil
		}
		pr, err := tx.GetPullRequest(ctx, op.EntityID)
		if err != nil {
			return nil, err
		}
		base.Verb = "pr." + string(*p.State)
		base.Text = fmt.Sprintf("%s PR #%d “%s”", *p.State, pr.Number, pr.Title)
		base.TaskID = pr.TaskID
		return base, nil
	case domain.OpReviewDecide:
		var p reviewPayload
		if err := decode(op, &p); err != nil {
			return nil, err
		}
		pr, err := tx.GetPullRequest(ctx, p.PrID)
		if err != nil {
			return nil, err
		}
		base.Verb = "pr.reviewed"
		if p.Decision == domain.ReviewAccepted {
			base.Text = fmt.Sprintf("approved PR #%d", pr.Number)
		} else {
			base.Text = fmt.Sprintf("requested changes on PR #%d", pr.Number)
		}
		base.TaskID = pr.TaskID
		return base, nil
	case domain.OpAgentRunStart:
		var p agentStartPayload
		if err := decode(op, &p); err != nil {
			return nil, err
		}
		if p.AgentID != "" {
			base.ActorID = p.AgentID
			base.ActorKind = domain.ActorAgent
		}
		base.Verb = string(op.Op)
		if p.TaskID != nil && *p.TaskID != "" {
			task, err := tx.GetTask(ctx, *p.TaskID)
			if err != nil && !notFound(err) {
				return nil, err
			}
			if task != nil {
				base.Text = fmt.Sprintf("started on “%s”", task.Title)
				base.TaskID = p.TaskID
			} else {
				base.Text = "started working"
			}
		} else {
			base.Text = "started working"
		}
		return base, nil
	case domain.OpGitPush:
		var p gitPushPayload
		if err := decode(op, &p); err != nil {
			return nil, err
		}
		base.Verb = "git.pushed"
		base.Text = pushText(p)
		base.Payload = map[string]any{"branch": p.Branch, "headSha": p.HeadSha, "commits": p.Commits}
		ids, err := tx.TaskIDsByBranch(ctx, p.Branch)
		if err != nil {
			return nil, err
		}
		if len(ids) == 1 {
			base.TaskID = domain.Ptr(ids[0])
		}
		return base, nil
	default:
		return nil, nil
	}
}

type agentStartPayload struct {
	AgentID  string  `json:"agentId"`
	CLI      *string `json:"cli"`
	Branch   *string `json:"branch"`
	TaskID   *string `json:"taskId"`
	ThreadID *string `json:"threadId"`
}

func statusLabel(s domain.TaskStatus) string {
	switch s {
	case domain.TaskInProgress:
		return "In progress"
	case domain.TaskReview:
		return "Review"
	case domain.TaskCompleted:
		return "Done"
	default:
		return "Backlog"
	}
}
