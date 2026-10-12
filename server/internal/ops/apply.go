package ops

import (
	"context"
	"fmt"
	"time"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/store"
)

func applyOp(ctx context.Context, tx store.Tx, op *domain.Op, now time.Time) error {
	if !op.Op.Valid() {
		return fmt.Errorf("%w: unknown op %q", ErrInvalid, op.Op)
	}
	switch op.Op {
	case domain.OpTaskCreate:
		return applyTaskCreate(ctx, tx, op, now)
	case domain.OpTaskUpdate:
		return applyTaskUpdate(ctx, tx, op, now)
	case domain.OpTaskAssign:
		return applyTaskAssign(ctx, tx, op, now)
	case domain.OpTaskUnassign:
		return applyTaskUnassign(ctx, tx, op)
	case domain.OpTaskFileAdd:
		return applyTaskFileAdd(ctx, tx, op, now)
	case domain.OpTaskFileRemove:
		return applyTaskFileRemove(ctx, tx, op)
	case domain.OpTaskLabelAdd:
		return applyTaskLabelAdd(ctx, tx, op, now)
	case domain.OpTaskLabelRemove:
		return applyTaskLabelRemove(ctx, tx, op)
	case domain.OpLabelCreate:
		return applyLabelCreate(ctx, tx, op, now)
	case domain.OpLabelUpdate:
		return applyLabelUpdate(ctx, tx, op)
	case domain.OpLabelDelete:
		return applyLabelDelete(ctx, tx, op)
	case domain.OpChecklistAdd:
		return applyChecklistAdd(ctx, tx, op, now)
	case domain.OpChecklistUpdate:
		return applyChecklistUpdate(ctx, tx, op, now)
	case domain.OpChecklistRemove:
		return applyChecklistRemove(ctx, tx, op)
	case domain.OpReviewDecide:
		return applyReviewDecide(ctx, tx, op, now)
	case domain.OpPrCreate:
		return applyPrCreate(ctx, tx, op, now)
	case domain.OpPrUpdate:
		return applyPrUpdate(ctx, tx, op, now)
	case domain.OpThreadCreate:
		return applyThreadCreate(ctx, tx, op, now)
	case domain.OpThreadUpdate:
		return applyThreadUpdate(ctx, tx, op, now)
	case domain.OpThreadParticipantAdd:
		return applyThreadParticipantAdd(ctx, tx, op, now)
	case domain.OpThreadParticipantRemove:
		return applyThreadParticipantRemove(ctx, tx, op)
	case domain.OpThreadContextAdd:
		return applyThreadContextAdd(ctx, tx, op, now)
	case domain.OpThreadContextRemove:
		return applyThreadContextRemove(ctx, tx, op)
	case domain.OpThreadConfigUpdate:
		return applyThreadConfigUpdate(ctx, tx, op, now)
	case domain.OpThreadRead:
		return applyThreadRead(ctx, tx, op)
	case domain.OpThreadTransfer:
		return applyThreadTransfer(ctx, tx, op)
	case domain.OpThreadDelete:
		return applyThreadDelete(ctx, tx, op)
	case domain.OpMessageCreate:
		return applyMessageCreate(ctx, tx, op, now)
	case domain.OpMessageUpdate:
		return applyMessageUpdate(ctx, tx, op, now)
	case domain.OpAgentRunStart:
		return applyAgentRunStart(ctx, tx, op, now)
	case domain.OpAgentRunUpdate:
		return applyAgentRunUpdate(ctx, tx, op, now)
	case domain.OpGitPush:
		return applyGitPush(ctx, tx, op, now)
	default:
		return fmt.Errorf("%w: op %q not implemented", ErrInvalid, op.Op)
	}
}
