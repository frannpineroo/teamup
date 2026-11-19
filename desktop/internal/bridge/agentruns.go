package bridge

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"log/slog"
	"path/filepath"
	"slices"
	"sync"
	"time"

	"github.com/frannpineroo/teamup/desktop/internal/gitsvc"
	"github.com/frannpineroo/teamup/desktop/internal/syncsvc"
)

const (
	// runRefreshEvery is how often a running agent's diffstat is read again.
	runRefreshEvery = 2 * time.Minute
	// runDiffstatThrottle spaces the updates that only change the diffstat.
	runDiffstatThrottle = 10 * time.Second
	// runPatchBytes caps the patch sent when the server asks for code (summarySendCode).
	runPatchBytes = 20 * 1024
)

// runWorkspace is what the reporter needs from a workspace's sync; *syncsvc.Workspace.
type runWorkspace interface {
	Features() syncsvc.Features
	Mutate(ctx context.Context, ops []json.RawMessage) error
}

// agentRuns reports each terminal that runs an agent CLI as an agent run: agent.run.start
// when it opens, agent.run.update on every status change, while it works and when it ends.
// It sends only metadata, the worktree's diffstat and, when the server asks for code, a
// patch; it never reads the agents' own session files. Each run has its own goroutine, so
// git never runs on a terminal's read path and a run's ops leave in order.
type agentRuns struct {
	workspace func(id string) runWorkspace // nil: that workspace does not sync
	locate    func(ctx context.Context, workspaceID, dir string) (branch, taskID string)
	actor     func(ctx context.Context) string
	now       func() time.Time
	diffstat  func(ctx context.Context, dir string) ([]gitsvc.DiffstatEntry, error)
	patch     func(ctx context.Context, dir string, maxBytes int) (string, error)
	every     time.Duration

	mu   sync.Mutex
	runs map[string]*agentRun // by terminal id
}

type agentRun struct {
	id, workspaceID, cli, taskID, dir string
	linkTask                          bool // take the task from the worktree's link

	mu     sync.Mutex
	queue  []func()
	signal chan struct{}

	// Owned by the run's goroutine.
	ws       runWorkspace // nil: the start was not sent, so nothing else is
	status   string
	finished bool
	diff     []gitsvc.DiffstatEntry // last sent
	sentAt   time.Time
}

func newAgentRuns(b *Bridge) *agentRuns {
	return &agentRuns{
		workspace: b.syncingWorkspace,
		locate:    b.runWorktree,
		actor:     b.userID,
		now:       time.Now,
		diffstat:  gitsvc.Diffstat,
		patch:     gitsvc.Patch,
		every:     runRefreshEvery,
		runs:      map[string]*agentRun{},
	}
}

// wireRuns makes the current Terminals report to the reporter.
func (b *Bridge) wireRuns() {
	b.Terminals.OnState = b.runs.state
	b.Terminals.OnExit = b.runs.exit
}

// syncingWorkspace is the workspace's sync if it runs on this device, else nil. It never
// creates one.
func (b *Bridge) syncingWorkspace(id string) runWorkspace {
	b.mu.Lock()
	defer b.mu.Unlock()
	if w, ok := b.workspaces[id]; ok {
		return w
	}
	return nil
}

// runWorktree finds the worktree dir is: its branch (empty on a detached HEAD) and the task
// it is linked to on this device.
func (b *Bridge) runWorktree(ctx context.Context, workspaceID, dir string) (string, string) {
	id, _, svc, err := b.cloneFor(ctx, workspaceID)
	if err != nil {
		return "", ""
	}
	list, err := b.worktrees(ctx, id, svc)
	if err != nil {
		return "", ""
	}
	want := realPath(dir)
	i := slices.IndexFunc(list, func(w WorktreeDTO) bool { return realPath(w.Path) == want })
	if i < 0 {
		return "", ""
	}
	return list[i].Branch, list[i].TaskID
}

func realPath(p string) string {
	if r, err := filepath.EvalSymlinks(p); err == nil {
		return r
	}
	return filepath.Clean(p)
}

func randomID(prefix string) string {
	b := make([]byte, 8)
	_, _ = rand.Read(b)
	return prefix + hex.EncodeToString(b)
}

// open starts reporting the terminal termID as a new run. With linkTask and no taskID, the
// task is the one the worktree is linked to.
func (r *agentRuns) open(termID, workspaceID, cli, taskID, dir string, linkTask bool) {
	run := &agentRun{id: randomID("run-"), workspaceID: workspaceID, cli: cli, taskID: taskID, dir: dir,
		linkTask: linkTask, signal: make(chan struct{}, 1)}
	r.mu.Lock()
	r.runs[termID] = run
	r.mu.Unlock()
	run.push(func() { r.start(run) })
	go r.loop(termID, run)
}

func (r *agentRuns) get(termID string) *agentRun {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.runs[termID]
}

// state hears termsvc's terminal:state. It only queues: termsvc holds its locks.
func (r *agentRuns) state(termID, state string) {
	status := map[string]string{"working": "running", "waiting": "paused"}[state]
	if run := r.get(termID); run != nil && status != "" {
		run.push(func() { r.change(run, status) })
	}
}

// exit hears the terminal's end: code 0 is a finished run, any other a failed one.
func (r *agentRuns) exit(termID string, code int) {
	status := "succeeded"
	if code != 0 {
		status = "failed"
	}
	if run := r.get(termID); run != nil {
		run.push(func() { r.finish(run, status) })
	}
}

// closed is the user closing a tab whose process still runs: the run is cancelled, and the
// exit that follows reports nothing.
func (r *agentRuns) closed(termID string) {
	if run := r.get(termID); run != nil {
		run.push(func() { r.finish(run, "cancelled") })
	}
}

// refresh reads a running agent's diffstat again; the run's ticker calls it.
func (r *agentRuns) refresh(termID string) {
	if run := r.get(termID); run != nil {
		run.push(func() { r.tick(run) })
	}
}

// flush waits until everything queued for termID so far has been handled.
func (r *agentRuns) flush(termID string) {
	run := r.get(termID)
	if run == nil {
		return
	}
	done := make(chan struct{})
	run.push(func() { close(done) })
	<-done
}

func (run *agentRun) push(f func()) {
	run.mu.Lock()
	run.queue = append(run.queue, f)
	run.mu.Unlock()
	select {
	case run.signal <- struct{}{}:
	default:
	}
}

func (run *agentRun) pop() []func() {
	run.mu.Lock()
	defer run.mu.Unlock()
	q := run.queue
	run.queue = nil
	return q
}

func (r *agentRuns) loop(termID string, run *agentRun) {
	ticker := time.NewTicker(r.every)
	defer ticker.Stop()
	for {
		select {
		case <-run.signal:
		case <-ticker.C:
			r.tick(run)
		}
		for _, f := range run.pop() {
			f()
		}
		if run.finished {
			r.mu.Lock()
			delete(r.runs, termID)
			r.mu.Unlock()
			// A flush queued while the run ended still gets its answer.
			for _, f := range run.pop() {
				f()
			}
			return
		}
	}
}

func (r *agentRuns) start(run *agentRun) {
	ws := r.workspace(run.workspaceID)
	if ws == nil {
		slog.Debug("agent run: workspace does not sync, not reported", "workspace", run.workspaceID)
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	payload := map[string]any{"cli": run.cli}
	branch, linked := "", ""
	if run.dir != "" {
		branch, linked = r.locate(ctx, run.workspaceID, run.dir)
	}
	if branch != "" {
		payload["branch"] = branch
	}
	if run.taskID == "" && run.linkTask {
		run.taskID = linked
	}
	if run.taskID != "" {
		payload["taskId"] = run.taskID
	}
	if r.send(ctx, ws, run, "agent.run.start", payload) {
		run.ws, run.status = ws, "running"
	}
}

func (r *agentRuns) change(run *agentRun, status string) {
	if run.ws == nil || run.finished || status == run.status {
		return
	}
	run.status = status
	r.update(run)
}

func (r *agentRuns) finish(run *agentRun, status string) {
	if run.finished {
		return
	}
	run.finished = true
	if run.ws == nil {
		return
	}
	run.status = status
	r.update(run)
}

// tick sends the diffstat of a running agent when it changed, at most every throttle.
func (r *agentRuns) tick(run *agentRun) {
	if run.ws == nil || run.finished || run.status != "running" {
		return
	}
	if r.now().Sub(run.sentAt) < runDiffstatThrottle {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	diff, err := r.diffstat(ctx, run.dir)
	if err != nil || slices.Equal(diff, run.diff) {
		return
	}
	r.sendUpdate(ctx, run, diff, err)
}

// update sends the run's status with a fresh diffstat.
func (r *agentRuns) update(run *agentRun) {
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	var diff []gitsvc.DiffstatEntry
	var err error
	if run.dir != "" {
		diff, err = r.diffstat(ctx, run.dir)
	}
	r.sendUpdate(ctx, run, diff, err)
}

func (r *agentRuns) sendUpdate(ctx context.Context, run *agentRun, diff []gitsvc.DiffstatEntry, diffErr error) {
	payload := map[string]any{"status": run.status}
	if diffErr != nil {
		slog.Debug("agent run: diffstat", "err", diffErr)
	} else if run.dir != "" {
		payload["diffstat"] = diff
	}
	if run.dir != "" && run.ws.Features().SummarySendCode {
		if p, err := r.patch(ctx, run.dir, runPatchBytes); err != nil {
			slog.Debug("agent run: patch", "err", err)
		} else if p != "" {
			payload["patch"] = p
		}
	}
	if r.send(ctx, run.ws, run, "agent.run.update", payload) && diffErr == nil {
		run.diff, run.sentAt = diff, r.now()
	}
}

func (r *agentRuns) send(ctx context.Context, ws runWorkspace, run *agentRun, kind string, payload map[string]any) bool {
	op, err := json.Marshal(map[string]any{
		"id": randomID("op-"), "op": kind, "entityType": "agentRun", "entityId": run.id,
		"actorId": r.actor(ctx), "actorKind": "user", "at": time.Now().UTC().Format(time.RFC3339Nano),
		"payload": payload,
	})
	if err == nil {
		err = ws.Mutate(ctx, []json.RawMessage{op})
	}
	if err != nil {
		slog.Warn("agent run: enqueue", "op", kind, "err", err)
		return false
	}
	return true
}
