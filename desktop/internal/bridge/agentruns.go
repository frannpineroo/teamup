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
	// runCloseWait bounds how long closing a tab waits for its cancelled update to be queued.
	runCloseWait = 5 * time.Second
	// runLeaveCheck is how long after the agent seems to leave the foreground the reporter
	// looks again before it ends the run: a failed look also reads as "no agent".
	runLeaveCheck = 10 * time.Second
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
	// locate finds the project worktree dir is in: its branch and linked task; false when
	// dir is not one of the project's worktrees.
	locate func(ctx context.Context, workspaceID, dir string) (branch, taskID string, ok bool)
	// taskKnown reports whether the task is in this device's copy of the workspace.
	taskKnown func(ctx context.Context, workspaceID, taskID string) bool
	actor     func(ctx context.Context) string
	now       func() time.Time
	diffstat  func(ctx context.Context, dir string) ([]gitsvc.DiffstatEntry, error)
	patch     func(ctx context.Context, dir string, maxBytes int) (string, error)
	every     time.Duration
	after     func(d time.Duration) <-chan time.Time
	gone      func(termID string) (bool, error) // a fresh look at the terminal's foreground

	mu   sync.Mutex
	runs map[string]*agentRun // by terminal id
	// targets survive run completion so the Overview can still reach a finished terminal.
	targetsByRun map[string]AgentRunTarget
	runsByTerm   map[string]string
}

// AgentRunTarget is the local, read-only link from a server run to its terminal and task.
type AgentRunTarget struct {
	TerminalID string `json:"terminalId"`
	TaskID     string `json:"taskId"`
	Status     string `json:"status"`
}

type agentRun struct {
	termID                            string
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
	leaveGen int // bumped by every state; a re-check only acts if it is still current
}

func newAgentRuns(b *Bridge) *agentRuns {
	return &agentRuns{
		workspace:    b.syncingWorkspace,
		locate:       b.runWorktree,
		taskKnown:    b.localTask,
		actor:        b.userID,
		now:          time.Now,
		diffstat:     gitsvc.Diffstat,
		patch:        gitsvc.Patch,
		every:        runRefreshEvery,
		after:        time.After,
		gone:         func(id string) (bool, error) { return b.Terminals.AgentGone(id) },
		runs:         map[string]*agentRun{},
		targetsByRun: map[string]AgentRunTarget{},
		runsByTerm:   map[string]string{},
	}
}

// AgentRunTarget looks up the local terminal associated with an agent run. Completed runs
// stay addressable while their terminal remains open; closing that terminal clears the link.
func (b *Bridge) AgentRunTarget(runID string) (*AgentRunTarget, error) {
	if runID == "" {
		return nil, nil
	}
	b.runs.mu.Lock()
	target, found := b.runs.targetsByRun[runID]
	b.runs.mu.Unlock()
	if !found {
		return nil, nil
	}
	return &target, nil
}

func (r *agentRuns) syncTarget(run *agentRun) {
	r.mu.Lock()
	if _, found := r.targetsByRun[run.id]; found {
		r.targetsByRun[run.id] = AgentRunTarget{TerminalID: run.termID, TaskID: run.taskID, Status: run.status}
	}
	r.mu.Unlock()
}

func (r *agentRuns) clearTarget(termID string) {
	r.mu.Lock()
	if runID := r.runsByTerm[termID]; runID != "" {
		delete(r.targetsByRun, runID)
		delete(r.runsByTerm, termID)
	}
	r.mu.Unlock()
}

// wireRuns makes the current Terminals report to the reporter.
func (b *Bridge) wireRuns() {
	b.Terminals.OnState = b.runs.state
	b.Terminals.OnExit = b.runs.exit
	b.Terminals.OnClose = b.runs.closed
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
// it is linked to on this device. false when dir is not a worktree of the project's clone.
func (b *Bridge) runWorktree(ctx context.Context, workspaceID, dir string) (string, string, bool) {
	id, _, svc, err := b.cloneFor(ctx, workspaceID)
	if err != nil {
		return "", "", false
	}
	list, err := b.worktrees(ctx, id, svc)
	if err != nil {
		return "", "", false
	}
	want := realPath(dir)
	i := slices.IndexFunc(list, func(w WorktreeDTO) bool { return realPath(w.Path) == want })
	if i < 0 {
		return "", "", false
	}
	return list[i].Branch, list[i].TaskID, true
}

// localTask reports whether the local snapshot, the ops stored after it or the outbox hold
// the task. A run started for a task the server no longer has would be rejected, and every
// update after it.
func (b *Bridge) localTask(ctx context.Context, workspaceID, taskID string) bool {
	snap, ok, err := b.store.Snapshot(ctx, workspaceID)
	if err != nil {
		return false
	}
	var since int64
	if ok {
		var body struct {
			Tasks []struct {
				ID string `json:"id"`
			} `json:"tasks"`
		}
		_ = json.Unmarshal(snap.Body, &body)
		for _, t := range body.Tasks {
			if t.ID == taskID {
				return true
			}
		}
		since = snap.Seq
	}
	var bodies []json.RawMessage
	if ops, err := b.store.OpsSince(ctx, workspaceID, since); err == nil {
		for _, op := range ops {
			bodies = append(bodies, op.Body)
		}
	}
	if queued, err := b.store.Outbox(ctx, workspaceID, 0); err == nil {
		for _, op := range queued {
			bodies = append(bodies, op.Body)
		}
	}
	for _, raw := range bodies {
		var op struct {
			Op       string `json:"op"`
			EntityID string `json:"entityId"`
		}
		if json.Unmarshal(raw, &op) == nil && op.Op == "task.create" && op.EntityID == taskID {
			return true
		}
	}
	return false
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
	run := &agentRun{termID: termID, id: randomID("run-"), workspaceID: workspaceID, cli: cli, taskID: taskID, dir: dir,
		linkTask: linkTask, signal: make(chan struct{}, 1)}
	r.mu.Lock()
	r.runs[termID] = run
	r.runsByTerm[termID] = run.id
	r.targetsByRun[run.id] = AgentRunTarget{TerminalID: termID, TaskID: taskID, Status: "queued"}
	r.mu.Unlock()
	run.push(func() { r.start(run) })
	go r.loop(termID, run)
}

func (r *agentRuns) get(termID string) *agentRun {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.runs[termID]
}

// state hears termsvc's terminal:state. It only queues: termsvc holds its locks. "" (no
// agent in the foreground) is confirmed by a second look before it ends the run.
func (r *agentRuns) state(termID, state string) {
	run := r.get(termID)
	if run == nil {
		return
	}
	if state == "" {
		run.push(func() { r.leaving(run) })
		return
	}
	status := map[string]string{"working": "running", "waiting": "paused"}[state]
	if status == "" {
		return
	}
	run.push(func() {
		run.leaveGen++
		r.change(run, status)
	})
}

// leaving schedules the second look at the foreground. Only an agent seen gone, with no
// state in between, ends the run, as succeeded (the agent's own exit code is not known);
// the shell's exit after it reports nothing.
func (r *agentRuns) leaving(run *agentRun) {
	if run.ws == nil || run.finished {
		return
	}
	run.leaveGen++
	gen := run.leaveGen
	wait := r.after(runLeaveCheck)
	go func() {
		<-wait
		run.push(func() {
			if run.finished || run.leaveGen != gen {
				return
			}
			gone, err := r.gone(run.termID)
			if err != nil {
				slog.Debug("agent run: foreground check", "err", err)
				return
			}
			if gone {
				r.finish(run, "succeeded")
			}
		})
	}()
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

// closed is teamup closing a tab whose process still runs (the user, a removed worktree,
// sign-out or quit): the run is cancelled, and the exit that follows reports nothing. It
// waits, up to runCloseWait, until the update is queued, so quitting does not lose it.
func (r *agentRuns) closed(termID string) {
	run := r.get(termID)
	if run == nil {
		r.clearTarget(termID)
		return
	}
	done := make(chan struct{})
	run.push(func() {
		r.finish(run, "cancelled")
		close(done)
	})
	select {
	case <-done:
	case <-time.After(runCloseWait):
	}
	r.clearTarget(termID)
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
	branch, linked, ok := r.locate(ctx, run.workspaceID, run.dir)
	if !ok {
		slog.Debug("agent run: not in a worktree of the project, not reported", "workspace", run.workspaceID)
		return
	}
	payload := map[string]any{"cli": run.cli}
	if branch != "" {
		payload["branch"] = branch
	}
	if run.taskID == "" && run.linkTask {
		run.taskID = linked
	}
	if run.taskID != "" && r.taskKnown(ctx, run.workspaceID, run.taskID) {
		payload["taskId"] = run.taskID
	}
	if r.send(ctx, ws, run, "agent.run.start", payload) {
		run.ws, run.status = ws, "running"
		r.syncTarget(run)
	}
}

func (r *agentRuns) change(run *agentRun, status string) {
	if run.ws == nil || run.finished || status == run.status {
		return
	}
	run.status = status
	r.syncTarget(run)
	r.update(run)
}

func (r *agentRuns) finish(run *agentRun, status string) {
	if run.finished {
		return
	}
	run.finished = true
	run.status = status
	r.syncTarget(run)
	if run.ws == nil {
		return
	}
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
