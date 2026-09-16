package ops

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/store"
)

var (
	ErrInvalid   = errors.New("ops: invalid")
	ErrForbidden = errors.New("ops: forbidden")
	ErrNotMember = errors.New("ops: not a workspace member")
)

func ApplyBatch(ctx context.Context, st store.Store, workspaceID, actorID string, actorKind domain.ActorKind, clientID string, batch []domain.Op) (applied []domain.Op, headSeq int64, err error) {
	if _, err := st.GetWorkspace(ctx, workspaceID); err != nil {
		return nil, 0, err
	}
	m, err := st.GetWorkspaceMembership(ctx, workspaceID, actorID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return nil, 0, ErrNotMember
		}
		return nil, 0, err
	}
	if !m.Role.CanWrite() {
		return nil, 0, fmt.Errorf("%w: role cannot write", ErrForbidden)
	}

	err = st.Apply(ctx, workspaceID, func(ctx context.Context, tx store.Tx) error {
		now := time.Now().UTC()
		var cid *string
		if clientID != "" {
			cid = domain.Ptr(clientID)
		}
		for i := range batch {
			in := batch[i]
			if in.ID == "" || in.EntityID == "" {
				return fmt.Errorf("%w: id and entityId are required", ErrInvalid)
			}
			if existing, err := tx.OpByID(ctx, in.ID); err == nil {
				applied = append(applied, *existing)
				continue
			} else if !errors.Is(err, store.ErrNotFound) {
				return err
			}
			in.ActorID = actorID
			in.ActorKind = actorKind
			in.ClientID = cid
			in.EntityType = in.Op.EntityType()
			in.At = now
			if err := applyOp(ctx, tx, &in, now); err != nil {
				return err
			}
			if _, err := tx.AppendOp(ctx, &in); err != nil {
				return err
			}
			if ev, err := deriveEvent(ctx, tx, workspaceID, in); err != nil {
				return err
			} else if ev != nil {
				if err := tx.AppendEvent(ctx, ev); err != nil {
					return err
				}
			}
			applied = append(applied, in)
		}
		return nil
	})
	if err != nil {
		return nil, 0, err
	}
	headSeq, err = st.HeadSeq(ctx, workspaceID)
	if err != nil {
		return nil, 0, err
	}
	return applied, headSeq, nil
}

func decode(op domain.Op, dst any) error {
	if len(op.Payload) == 0 {
		op.Payload = json.RawMessage(`{}`)
	}
	if err := json.Unmarshal(op.Payload, dst); err != nil {
		return fmt.Errorf("%w: payload: %v", ErrInvalid, err)
	}
	return nil
}

func notFound(err error) bool {
	return errors.Is(err, store.ErrNotFound)
}
