package bridge

import (
	"context"
	"encoding/json"
	"time"

	"github.com/frannpineroo/teamup/desktop/internal/assignwatch"
	"github.com/frannpineroo/teamup/desktop/internal/localstore"
)

// AssignmentDTO is a task someone assigned to the user that they have not opened yet; also
// the payload of the assignment:new event.
type AssignmentDTO struct {
	WorkspaceID   string    `json:"workspaceId"`
	WorkspaceName string    `json:"workspaceName"`
	TaskID        string    `json:"taskId"`
	TaskTitle     string    `json:"taskTitle"`
	ActorID       string    `json:"actorId"`
	ActorName     string    `json:"actorName"`
	OpSeq         int64     `json:"opSeq"`
	At            time.Time `json:"at"`
}

// UnseenAssignments returns the assignments the user has not opened yet, oldest first.
func (b *Bridge) UnseenAssignments() ([]AssignmentDTO, error) {
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	list, err := b.store.UnseenAssignments(ctx)
	if err != nil {
		return nil, toError(err)
	}
	names := b.workspaceNames(ctx)
	out := make([]AssignmentDTO, 0, len(list))
	for _, a := range list {
		out = append(out, assignmentDTO(a, names))
	}
	return out, nil
}

// SeeAssignment records that the user opened the task.
func (b *Bridge) SeeAssignment(workspaceID, taskID string) error {
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	return toError(b.store.SeeAssignment(ctx, workspaceID, taskID))
}

// CheckAssignments reads every project's ops now instead of at the next interval.
func (b *Bridge) CheckAssignments() {
	b.mu.Lock()
	watcher := b.watcher
	b.mu.Unlock()
	if watcher != nil {
		watcher.Poke()
	}
}

func assignmentDTO(a localstore.Assignment, names map[string]string) AssignmentDTO {
	return AssignmentDTO{WorkspaceID: a.WorkspaceID, WorkspaceName: names[a.WorkspaceID], TaskID: a.TaskID, TaskTitle: a.TaskTitle,
		ActorID: a.ActorID, ActorName: a.ActorName, OpSeq: a.OpSeq, At: a.At}
}

type meWorkspaces struct {
	User struct {
		ID string `json:"id"`
	} `json:"user"`
	Workspaces []struct {
		ID   string `json:"id"`
		Name string `json:"name"`
	} `json:"workspaces"`
}

// workspaceNames reads the names from the cached /me.
func (b *Bridge) workspaceNames(ctx context.Context) map[string]string {
	names := map[string]string{}
	raw, found, err := b.store.Me(ctx)
	if err != nil || !found {
		return names
	}
	var me meWorkspaces
	if json.Unmarshal(raw, &me) == nil {
		for _, ws := range me.Workspaces {
			names[ws.ID] = ws.Name
		}
	}
	return names
}

func (b *Bridge) watcherMe(ctx context.Context) (string, []assignwatch.Workspace, error) {
	raw, err := b.auth.Me(ctx)
	if err != nil {
		return "", nil, err
	}
	var me meWorkspaces
	if err := json.Unmarshal(raw, &me); err != nil {
		return "", nil, err
	}
	workspaces := make([]assignwatch.Workspace, 0, len(me.Workspaces))
	for _, ws := range me.Workspaces {
		workspaces = append(workspaces, assignwatch.Workspace{ID: ws.ID, Name: ws.Name})
	}
	return me.User.ID, workspaces, nil
}

// startAssignments runs the watcher while there is a session, if it is not running already.
func (b *Bridge) startAssignments() {
	if b.AssignmentInterval <= 0 {
		return
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.watcher != nil {
		return
	}
	watcher := &assignwatch.Watcher{API: b.auth, Store: b.store, Me: b.watcherMe, Interval: b.AssignmentInterval,
		Emit: func(a localstore.Assignment) {
			ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
			defer cancel()
			b.emit.Emit("assignment:new", assignmentDTO(a, b.workspaceNames(ctx)))
		}}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		defer close(done)
		watcher.Run(ctx)
	}()
	b.watcher = watcher
	b.stopWatcher = func() {
		cancel()
		<-done
	}
}

func (b *Bridge) stopAssignments() {
	b.mu.Lock()
	stop := b.stopWatcher
	b.watcher, b.stopWatcher = nil, nil
	b.mu.Unlock()
	if stop != nil {
		stop()
	}
}
