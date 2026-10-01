package bridge

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"log/slog"
	"strconv"
	"time"

	"github.com/frannpineroo/teamup/desktop/internal/gitsvc"
	"github.com/frannpineroo/teamup/desktop/internal/localstore"
)

// pushOpID is stable for one reflog entry, so reading it twice sends the same op and the
// server drops the repeat. The time is part of it: pushing a sha already pushed is a push.
func pushOpID(workspaceID string, p gitsvc.Push) string {
	sum := sha256.Sum256([]byte(workspaceID + "\x00" + p.Ref + "\x00" + p.HeadSHA + "\x00" + strconv.FormatInt(p.At.Unix(), 10)))
	return "push_" + hex.EncodeToString(sum[:])[:32]
}

// scanPushes turns the pushes made from the linked clone since the last read into git.push
// ops. It never reports to the user: a failure is logged and the next read retries.
func (b *Bridge) scanPushes() {
	b.scanMu.Lock()
	defer b.scanMu.Unlock()
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	id := b.activeID()
	f, svc, err := b.linked(ctx)
	if err != nil || f.State != "linked" || id == "" {
		return
	}
	stored, err := b.store.PushCursors(ctx, id)
	if err != nil {
		slog.Warn("push scan: cursors", "err", err)
		return
	}
	since := make(map[string]gitsvc.Cursor, len(stored))
	for ref, c := range stored {
		since[ref] = gitsvc.Cursor{SHA: c.SHA, At: c.At}
	}
	pushes, next, err := svc.Pushes(ctx, since)
	if err != nil {
		slog.Warn("push scan: reflog", "err", err)
		return
	}
	if len(stored) == 0 {
		pushes = nil // first read of this clone: baseline only
	}
	if len(pushes) > 0 {
		w, err := b.workspace(id)
		if err != nil {
			return
		}
		if err := w.Mutate(ctx, b.pushOps(ctx, id, pushes)); err != nil {
			slog.Warn("push scan: enqueue", "err", err)
			return
		}
	}
	// The "" row marks the baseline as taken, so a clone with no origin refs yet (a new
	// repository) still reports its first publish. Pushes never sees a ref named "".
	save := map[string]localstore.PushCursor{"": {}}
	for ref, c := range next {
		save[ref] = localstore.PushCursor{SHA: c.SHA, At: c.At}
	}
	if err := b.store.SavePushCursors(ctx, id, save); err != nil {
		slog.Warn("push scan: save cursors", "err", err)
	}
}

func (b *Bridge) pushOps(ctx context.Context, workspaceID string, pushes []gitsvc.Push) []json.RawMessage {
	actor := b.userID(ctx)
	ops := make([]json.RawMessage, 0, len(pushes))
	for _, p := range pushes {
		op, _ := json.Marshal(map[string]any{
			"id": pushOpID(workspaceID, p), "op": "git.push", "entityType": "branch", "entityId": p.Branch,
			"actorId": actor, "actorKind": "user", "at": time.Now().UTC().Format(time.RFC3339Nano),
			"payload": map[string]any{"branch": p.Branch, "headSha": p.HeadSHA, "commits": p.Commits,
				"forced": p.Forced, "newBranch": p.NewBranch},
		})
		ops = append(ops, op)
	}
	return ops
}

// userID is the signed-in user from the cached /me; the server sets the actor anyway.
func (b *Bridge) userID(ctx context.Context) string {
	me, ok, err := b.store.Me(ctx)
	if err != nil || !ok {
		return ""
	}
	var body struct {
		User struct {
			ID string `json:"id"`
		} `json:"user"`
	}
	_ = json.Unmarshal(me, &body)
	return body.User.ID
}
