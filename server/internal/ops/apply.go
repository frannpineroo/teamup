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
	case domain.OpChecklistAdd:
		return applyChecklistAdd(ctx, tx, op, now)
	case domain.OpChecklistUpdate:
		return applyChecklistUpdate(ctx, tx, op, now)
	case domain.OpChecklistRemove:
		return applyChecklistRemove(ctx, tx, op)
	case domain.OpReviewDecide:
		return applyReviewDecide(ctx, tx, op, now)
	default:
		return fmt.Errorf("%w: op %q not implemented", ErrInvalid, op.Op)
	}
}
