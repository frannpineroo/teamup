package ops

import (
	"context"
	"fmt"
	"time"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/store"
)

type agentUpdatePayload struct {
	Status domain.AgentRunStatus `json:"status"`
	Error  *string               `json:"error"`
}

func applyAgentRunStart(ctx context.Context, tx store.Tx, op *domain.Op, now time.Time) error {
	var p agentStartPayload
	if err := decode(*op, &p); err != nil {
		return err
	}
	if p.AgentID == "" {
		return fmt.Errorf("%w: agentId is required", ErrInvalid)
	}
	ok, err := tx.ActorExists(ctx, p.AgentID, domain.ActorAgent)
	if err != nil {
		return err
	}
	if !ok {
		return fmt.Errorf("%w: unknown agent", ErrInvalid)
	}
	if p.ThreadID != nil && *p.ThreadID != "" {
		if _, err := requireThread(ctx, tx, *p.ThreadID, op.ActorID); err != nil {
			return err
		}
	}
	ws, err := tx.Workspace(ctx)
	if err != nil {
		return err
	}
	return tx.PutAgentRun(ctx, &domain.AgentRun{
		ID:          op.EntityID,
		WorkspaceID: ws.ID,
		AgentID:     domain.Ptr(p.AgentID),
		ThreadID:    p.ThreadID,
		TaskID:      p.TaskID,
		Status:      domain.RunRunning,
		StartedAt:   domain.Ptr(now),
		CreatedAt:   now,
		UpdatedAt:   now,
	})
}

func applyAgentRunUpdate(ctx context.Context, tx store.Tx, op *domain.Op, now time.Time) error {
	run, err := tx.GetAgentRun(ctx, op.EntityID)
	if err != nil {
		if notFound(err) {
			return fmt.Errorf("%w: unknown agent run", ErrInvalid)
		}
		return err
	}
	var p agentUpdatePayload
	if err := decode(*op, &p); err != nil {
		return err
	}
	if !p.Status.Valid() {
		return fmt.Errorf("%w: invalid status", ErrInvalid)
	}
	run.Status = p.Status
	run.Error = p.Error
	run.UpdatedAt = now
	switch p.Status {
	case domain.RunSucceeded, domain.RunFailed, domain.RunCancelled:
		run.FinishedAt = domain.Ptr(now)
	}
	return tx.PutAgentRun(ctx, run)
}
