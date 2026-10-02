package ops

import (
	"context"
	"time"

	"github.com/frannpineroo/teamup/server/internal/crypto"
	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/store"
)

// RemoveMember takes userID out of the workspace in one transaction: out of each of its
// groups (one thread.participant.remove op per group, by actorID, with the owner
// hand-over), then out of the workspace and, when it was their last project there, out of
// the org. The caller has already checked who may do this; the returned ops are for the hub.
func RemoveMember(ctx context.Context, st store.Store, workspaceID, actorID, userID string) ([]domain.Op, error) {
	var applied []domain.Op
	err := st.Apply(ctx, workspaceID, func(ctx context.Context, tx store.Tx) error {
		applied = nil
		now := time.Now().UTC()
		groups, err := tx.GroupThreadsWithParticipant(ctx, userID)
		if err != nil {
			return err
		}
		for _, threadID := range groups {
			newOwner, deleted, err := leaveGroup(ctx, tx, threadID, userID)
			if err != nil {
				return err
			}
			payload, err := removePayload(userID, newOwner, deleted)
			if err != nil {
				return err
			}
			id, err := crypto.RandomID("op")
			if err != nil {
				return err
			}
			op := domain.Op{ID: id, Op: domain.OpThreadParticipantRemove, EntityType: domain.OpThreadParticipantRemove.EntityType(),
				EntityID: threadID, Payload: payload, ActorID: actorID, ActorKind: domain.ActorUser, At: now}
			if op.Seq, err = tx.AppendOp(ctx, &op); err != nil {
				return err
			}
			applied = append(applied, op)
		}
		return tx.RemoveWorkspaceMember(ctx, userID)
	})
	if err != nil {
		return nil, err
	}
	return applied, nil
}
