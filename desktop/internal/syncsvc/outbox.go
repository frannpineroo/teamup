package syncsvc

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"

	"github.com/frannpineroo/teamup/desktop/internal/auth"
	"github.com/frannpineroo/teamup/desktop/internal/localstore"
)

// batchSize is the server's per-connection ops rate limit (shared/api.md).
const batchSize = 100

// Mutate queues local ops for the server and returns; the frontend has already applied
// them. Every op needs an id: it is the idempotency key that makes resending safe.
func (w *Workspace) Mutate(ctx context.Context, ops []json.RawMessage) error {
	queued := make([]localstore.OutboxOp, 0, len(ops))
	for _, op := range ops {
		var head struct {
			ID string `json:"id"`
		}
		if err := json.Unmarshal(op, &head); err != nil || head.ID == "" {
			return &auth.HTTPError{Status: http.StatusBadRequest, Code: "bad_request", Message: "every op needs an id"}
		}
		queued = append(queued, localstore.OutboxOp{ID: head.ID, Body: op})
	}
	if err := w.cfg.Store.Enqueue(ctx, w.cfg.WorkspaceID, queued); err != nil {
		return err
	}
	select {
	case w.kick <- struct{}{}:
	default:
	}
	return nil
}

// drainLoop runs while one connection is up: it drains the outbox now and after every
// Mutate. It has its own backoff so a slow retry never stalls the stream reader.
func (w *Workspace) drainLoop(ctx context.Context) {
	bo := &Backoff{Min: w.cfg.Backoff.Min, Max: w.cfg.Backoff.Max, Rand: w.cfg.Backoff.Rand}
	for {
		if err := w.drain(ctx, bo); err != nil {
			if errors.Is(err, auth.ErrSignedOut) {
				w.status(Status{Status: "error", Detail: "signed out"})
			}
			return
		}
		select {
		case <-ctx.Done():
			return
		case <-w.kick:
		}
	}
}

// drain sends the outbox in order until it is empty. It returns nil when the outbox is
// empty, and an error only when draining has to stop (connection gone, signed out).
func (w *Workspace) drain(ctx context.Context, bo *Backoff) error {
	syncing := false
	for {
		batch, err := w.cfg.Store.Outbox(ctx, w.cfg.WorkspaceID, batchSize)
		if err != nil {
			return err
		}
		if len(batch) == 0 {
			if syncing {
				w.status(Status{Status: "live"})
			}
			return nil
		}
		if !syncing {
			syncing = true
			w.status(Status{Status: "syncing"})
		}
		err = w.post(ctx, batch)
		switch {
		case err == nil:
			bo.Reset()
			if err := w.dequeue(ctx, batch); err != nil {
				return err
			}
		case rejected(err):
			if err := w.isolate(ctx, batch); err != nil {
				if !transient(ctx, err) {
					return err
				}
				if err := w.cfg.Sleep(ctx, bo.Next()); err != nil {
					return err
				}
			}
		case transient(ctx, err):
			if err := w.cfg.Sleep(ctx, bo.Next()); err != nil {
				return err
			}
		default:
			return err
		}
	}
}

// isolate resends a rejected batch one op at a time: the server applies a batch all or
// nothing, so one bad op would otherwise hold back every good op queued with it.
func (w *Workspace) isolate(ctx context.Context, batch []localstore.OutboxOp) error {
	var dropped []string
	defer func() {
		if len(dropped) > 0 {
			w.status(Status{Status: "syncing", Resync: true,
				Detail: fmt.Sprintf("the server rejected %d op(s)", len(dropped))})
		}
	}()
	for _, op := range batch {
		err := w.post(ctx, []localstore.OutboxOp{op})
		switch {
		case err == nil:
		case rejected(err):
			dropped = append(dropped, op.ID)
		default:
			return err
		}
		if err := w.dequeue(ctx, []localstore.OutboxOp{op}); err != nil {
			return err
		}
	}
	return nil
}

func (w *Workspace) post(ctx context.Context, batch []localstore.OutboxOp) error {
	ops := make([]json.RawMessage, len(batch))
	for i, op := range batch {
		ops[i] = op.Body
	}
	body := map[string]any{"clientId": w.cfg.ClientID, "ops": ops}
	return w.cfg.API.Do(ctx, http.MethodPost, "/v1/workspaces/"+w.cfg.WorkspaceID+"/mutations", body, nil)
}

func (w *Workspace) dequeue(ctx context.Context, batch []localstore.OutboxOp) error {
	ids := make([]string, len(batch))
	for i, op := range batch {
		ids[i] = op.ID
	}
	return w.cfg.Store.Dequeue(ctx, w.cfg.WorkspaceID, ids)
}

// rejected is a verdict on the ops themselves: resending them unchanged cannot succeed.
func rejected(err error) bool {
	var he *auth.HTTPError
	return errors.As(err, &he) && (he.Status == http.StatusBadRequest || he.Status == http.StatusForbidden)
}

// transient covers everything worth retrying: network errors and timeouts, 5xx, 429.
// A signed-out session and the end of the connection (ctx) are final.
func transient(ctx context.Context, err error) bool {
	if ctx.Err() != nil || errors.Is(err, auth.ErrSignedOut) {
		return false
	}
	return !rejected(err)
}
