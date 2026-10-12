package ops

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/store"
)

type messageCreatePayload struct {
	ThreadID   string                `json:"threadId"`
	Body       string                `json:"body"`
	AuthorKind *domain.ActorKind     `json:"authorKind"`
	Anchor     *domain.MessageAnchor `json:"anchor"`
}

type messageUpdatePayload struct {
	Body string `json:"body"`
}

func applyMessageCreate(ctx context.Context, tx store.Tx, op *domain.Op, now time.Time) error {
	var p messageCreatePayload
	if err := decode(*op, &p); err != nil {
		return err
	}
	if p.ThreadID == "" || strings.TrimSpace(p.Body) == "" {
		return fmt.Errorf("%w: threadId and body are required", ErrInvalid)
	}
	th, err := requireThread(ctx, tx, p.ThreadID, op.ActorID)
	if err != nil {
		return err
	}
	if p.Anchor != nil {
		if err := checkAnchor(ctx, tx, th, *p.Anchor); err != nil {
			return err
		}
	}
	kind := op.ActorKind
	if p.AuthorKind != nil {
		kind = *p.AuthorKind
	}
	return tx.PutMessage(ctx, &domain.Message{
		ID: op.EntityID, ThreadID: p.ThreadID, AuthorID: op.ActorID, AuthorKind: kind,
		Body: p.Body, Anchor: p.Anchor, CreatedAt: now,
	})
}

func applyMessageUpdate(ctx context.Context, tx store.Tx, op *domain.Op, now time.Time) error {
	msg, err := tx.GetMessage(ctx, op.EntityID)
	if err != nil {
		if notFound(err) {
			return fmt.Errorf("%w: unknown message", ErrInvalid)
		}
		return err
	}
	if _, err := requireThread(ctx, tx, msg.ThreadID, op.ActorID); err != nil {
		return err
	}
	if msg.AuthorID != op.ActorID {
		return fmt.Errorf("%w: only the author can edit a message", ErrForbidden)
	}
	var p messageUpdatePayload
	if err := decode(*op, &p); err != nil {
		return err
	}
	if strings.TrimSpace(p.Body) == "" {
		return fmt.Errorf("%w: body is required", ErrInvalid)
	}
	msg.Body = p.Body
	msg.EditedAt = domain.Ptr(now)
	return tx.PutMessage(ctx, msg)
}
