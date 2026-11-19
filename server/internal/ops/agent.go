package ops

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/store"
)

// maxDiffstatEntries caps the stored diffstat; extra entries are dropped.
const maxDiffstatEntries = 200

type agentUpdatePayload struct {
	Status   domain.AgentRunStatus  `json:"status"`
	Error    *string                `json:"error"`
	Diffstat []domain.DiffstatEntry `json:"diffstat"`
	// Patch only travels in the oplog; it is never stored on the run.
	Patch *string `json:"patch"`
}

func applyAgentRunStart(ctx context.Context, tx store.Tx, op *domain.Op, now time.Time) error {
	var p agentStartPayload
	if err := decode(*op, &p); err != nil {
		return err
	}
	cli := trimmedPtr(p.CLI)
	if p.AgentID == "" && cli == nil {
		return fmt.Errorf("%w: agentId or cli is required", ErrInvalid)
	}
	if p.AgentID != "" {
		ok, err := tx.ActorExists(ctx, p.AgentID, domain.ActorAgent)
		if err != nil {
			return err
		}
		if !ok {
			return fmt.Errorf("%w: unknown agent", ErrInvalid)
		}
	}
	if p.TaskID != nil && *p.TaskID != "" {
		if _, err := tx.GetTask(ctx, *p.TaskID); err != nil {
			if notFound(err) {
				return fmt.Errorf("%w: unknown task", ErrInvalid)
			}
			return err
		}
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
		ID:             op.EntityID,
		WorkspaceID:    ws.ID,
		AgentID:        trimmedPtr(&p.AgentID),
		CLI:            cli,
		Branch:         trimmedPtr(p.Branch),
		StartedBy:      domain.Ptr(op.ActorID),
		ThreadID:       p.ThreadID,
		TaskID:         p.TaskID,
		Status:         domain.RunRunning,
		StartedAt:      domain.Ptr(now),
		LastActivityAt: domain.Ptr(now),
		CreatedAt:      now,
		UpdatedAt:      now,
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
	ws, err := tx.Workspace(ctx)
	if err != nil {
		return err
	}
	if run.WorkspaceID != ws.ID {
		return fmt.Errorf("%w: unknown agent run", ErrInvalid)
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
	run.LastActivityAt = domain.Ptr(now)
	if p.Diffstat != nil {
		if len(p.Diffstat) > maxDiffstatEntries {
			p.Diffstat = p.Diffstat[:maxDiffstatEntries]
		}
		run.Diffstat = p.Diffstat
	}
	switch p.Status {
	case domain.RunSucceeded, domain.RunFailed, domain.RunCancelled:
		run.FinishedAt = domain.Ptr(now)
	}
	return tx.PutAgentRun(ctx, run)
}

// trimmedPtr returns nil for nil or blank strings, otherwise the trimmed value.
func trimmedPtr(s *string) *string {
	if s == nil {
		return nil
	}
	v := strings.TrimSpace(*s)
	if v == "" {
		return nil
	}
	return &v
}
