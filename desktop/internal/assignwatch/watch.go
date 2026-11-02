// Package assignwatch finds tasks assigned to the user in every project they are in, by
// reading each project's ops with a local cursor. It is the one source of those assignments:
// the sync of the open project may replace its snapshot without passing ops along.
package assignwatch

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"sync"
	"time"

	"github.com/frannpineroo/teamup/desktop/internal/auth"
	"github.com/frannpineroo/teamup/desktop/internal/localstore"
)

const pageSize = 500

type API interface {
	Do(ctx context.Context, method, path string, body, out any) error
}

type Store interface {
	AssignmentCursor(ctx context.Context, workspaceID string) (int64, bool, error)
	SetAssignmentCursor(ctx context.Context, workspaceID string, seq int64) error
	DeleteAssignmentCursor(ctx context.Context, workspaceID string) error
	AddUnseenAssignment(ctx context.Context, a localstore.Assignment) error
}

type Workspace struct{ ID, Name string }

type Watcher struct {
	API      API
	Store    Store
	Emit     func(localstore.Assignment)
	Me       func(ctx context.Context) (userID string, workspaces []Workspace, err error)
	Interval time.Duration

	pokeOnce sync.Once
	pokes    chan struct{}
}

func (w *Watcher) pokeChan() chan struct{} {
	w.pokeOnce.Do(func() { w.pokes = make(chan struct{}, 1) })
	return w.pokes
}

// Poke asks Run for a pass now instead of at the next interval.
func (w *Watcher) Poke() {
	select {
	case w.pokeChan() <- struct{}{}:
	default:
	}
}

// Run checks on Poke and every Interval until ctx ends. It does not check on entry: nobody may
// be listening yet, and an assignment emitted then would be lost with its cursor already moved.
// The frontend pokes once it listens.
func (w *Watcher) Run(ctx context.Context) {
	ticker := time.NewTicker(w.Interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		case <-w.pokeChan():
		}
		w.Check(ctx)
	}
}

// Check is one pass over every project. Being offline or signed out ends the pass with the
// cursors untouched, so the next pass reads the same ops. A project the user was removed
// from loses its cursor and the others go on.
func (w *Watcher) Check(ctx context.Context) {
	userID, workspaces, err := w.Me(ctx)
	if err != nil {
		return
	}
	for _, ws := range workspaces {
		err := w.checkWorkspace(ctx, userID, ws.ID)
		var he *auth.HTTPError
		if errors.As(err, &he) && (he.Status == http.StatusForbidden || he.Status == http.StatusNotFound) {
			if err := w.Store.DeleteAssignmentCursor(ctx, ws.ID); err != nil {
				return
			}
			continue
		}
		if err != nil {
			return
		}
	}
}

type op struct {
	Seq      int64           `json:"seq"`
	Op       string          `json:"op"`
	EntityID string          `json:"entityId"`
	ActorID  string          `json:"actorId"`
	At       time.Time       `json:"at"`
	Payload  json.RawMessage `json:"payload"`
}

type opsPage struct {
	Ops     []op  `json:"ops"`
	Seq     int64 `json:"seq"`
	HasMore bool  `json:"hasMore"`
}

func (w *Watcher) readOps(ctx context.Context, workspaceID string, since int64, limit int) (opsPage, error) {
	var page opsPage
	path := fmt.Sprintf("/v1/workspaces/%s/ops?since=%d&limit=%d", workspaceID, since, limit)
	err := w.API.Do(ctx, http.MethodGet, path, nil, &page)
	return page, err
}

func (w *Watcher) checkWorkspace(ctx context.Context, userID, workspaceID string) error {
	cursor, known, err := w.Store.AssignmentCursor(ctx, workspaceID)
	if err != nil {
		return err
	}
	if !known {
		// A project seen for the first time starts at its head: nothing old alerts.
		page, err := w.readOps(ctx, workspaceID, 0, 1)
		if err != nil {
			return err
		}
		return w.Store.SetAssignmentCursor(ctx, workspaceID, page.Seq)
	}
	names := memberNames{api: w.API, workspaceID: workspaceID}
	for {
		page, err := w.readOps(ctx, workspaceID, cursor, pageSize)
		if err != nil {
			return err
		}
		for _, o := range page.Ops {
			title, assigned := assignedTo(o, userID)
			if !assigned {
				continue
			}
			a := localstore.Assignment{WorkspaceID: workspaceID, TaskID: o.EntityID, TaskTitle: title,
				ActorID: o.ActorID, ActorName: names.of(ctx, o.ActorID), OpSeq: o.Seq, At: o.At}
			if err := w.Store.AddUnseenAssignment(ctx, a); err != nil {
				return err
			}
			w.Emit(a)
		}
		// The last op read, not the head: an op may land between the read and the head.
		if len(page.Ops) > 0 {
			cursor = page.Ops[len(page.Ops)-1].Seq
			if err := w.Store.SetAssignmentCursor(ctx, workspaceID, cursor); err != nil {
				return err
			}
		}
		if !page.HasMore || len(page.Ops) == 0 {
			return nil
		}
	}
}

// assignedTo reports whether someone else assigned the op's task to userID, and the task's
// title when the op carries it.
func assignedTo(o op, userID string) (title string, assigned bool) {
	if o.ActorID == userID {
		return "", false
	}
	switch o.Op {
	case "task.assign":
		var p struct {
			ActorID string `json:"actorId"`
		}
		if json.Unmarshal(o.Payload, &p) == nil && p.ActorID == userID {
			return "", true
		}
	case "task.create":
		var p struct {
			Title       string   `json:"title"`
			AssigneeIDs []string `json:"assigneeIds"`
		}
		if json.Unmarshal(o.Payload, &p) == nil && slices.Contains(p.AssigneeIDs, userID) {
			return p.Title, true
		}
	}
	return "", false
}

// memberNames reads a project's members once, and only if an assignment needs a name.
type memberNames struct {
	api         API
	workspaceID string
	names       map[string]string
}

func (m *memberNames) of(ctx context.Context, userID string) string {
	if m.names == nil {
		m.names = map[string]string{}
		var body struct {
			Members []struct {
				User struct {
					ID   string `json:"id"`
					Name string `json:"name"`
				} `json:"user"`
			} `json:"members"`
		}
		if err := m.api.Do(ctx, http.MethodGet, "/v1/workspaces/"+m.workspaceID+"/members", nil, &body); err == nil {
			for _, member := range body.Members {
				m.names[member.User.ID] = member.User.Name
			}
		}
	}
	return m.names[userID]
}
