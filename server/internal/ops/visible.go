package ops

import (
	"context"
	"encoding/json"
	"slices"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/store"
)

// VisibleOps keeps ops the viewer may see, in seq order.
func VisibleOps(ctx context.Context, st store.Store, workspaceID, viewerID string, batch []domain.Op) ([]domain.Op, error) {
	snap, err := st.Snapshot(ctx, workspaceID, viewerID)
	if err != nil {
		return nil, err
	}
	threads := make(map[string]bool, len(snap.Threads))
	for _, th := range snap.Threads {
		threads[th.ID] = true
	}
	messages := make(map[string]string, len(snap.Messages))
	for _, m := range snap.Messages {
		messages[m.ID] = m.ThreadID
	}
	out := make([]domain.Op, 0, len(batch))
	for _, op := range batch {
		if visibleOp(op, threads, messages) || removesViewer(op, viewerID) || deletedFor(op, viewerID) {
			out = append(out, op)
		}
	}
	return out, nil
}

func visibleOp(op domain.Op, threads map[string]bool, messages map[string]string) bool {
	switch op.Op.EntityType() {
	case "thread":
		return threads[op.EntityID]
	case "message":
		if tid := threadIDOf(op); tid != "" {
			return threads[tid]
		}
		if tid, ok := messages[op.EntityID]; ok {
			return threads[tid]
		}
		return false
	default:
		return true
	}
}

// removesViewer reports whether op takes viewerID out of a thread. After it the viewer can
// no longer see the thread, but they still need this op to drop it from their device.
func removesViewer(op domain.Op, viewerID string) bool {
	if op.Op != domain.OpThreadParticipantRemove {
		return false
	}
	var p struct {
		ActorID string `json:"actorId"`
	}
	_ = json.Unmarshal(op.Payload, &p)
	return p.ActorID == viewerID
}

func threadIDOf(op domain.Op) string {
	var p struct {
		ThreadID string `json:"threadId"`
	}
	_ = json.Unmarshal(op.Payload, &p)
	return p.ThreadID
}

// CollectVisible walks the raw oplog until it has limit visible ops or the log is exhausted.
func CollectVisible(ctx context.Context, st store.Store, workspaceID, viewerID string, since int64, limit int) ([]domain.Op, bool, error) {
	if limit <= 0 {
		limit = 500
	}
	if limit > 2000 {
		limit = 2000
	}
	var out []domain.Op
	cursor := since
	for {
		page, more, err := st.ListOps(ctx, workspaceID, cursor, 500)
		if err != nil {
			return nil, false, err
		}
		vis, err := VisibleOps(ctx, st, workspaceID, viewerID, page)
		if err != nil {
			return nil, false, err
		}
		for _, op := range vis {
			out = append(out, op)
			if len(out) == limit {
				return out, true, nil
			}
		}
		if !more {
			return out, false, nil
		}
		cursor = page[len(page)-1].Seq
	}
}

// deletedFor reports whether op deleted a thread viewerID was in. The thread no longer
// exists, so its former participants travel in the payload.
func deletedFor(op domain.Op, viewerID string) bool {
	if op.Op != domain.OpThreadDelete {
		return false
	}
	var p struct {
		ParticipantIDs []string `json:"participantIds"`
	}
	_ = json.Unmarshal(op.Payload, &p)
	return slices.Contains(p.ParticipantIDs, viewerID)
}
