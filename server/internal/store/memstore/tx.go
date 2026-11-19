package memstore

import (
	"context"
	"fmt"
	"sort"
	"strings"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/store"
)

// Apply runs fn against a shallow copy of the workspace bucket and only publishes the
// copy if fn returns nil. Every mutator below replaces map entries rather than mutating
// through the stored pointers, so copying one level of maps is enough to make a failed
// batch leave no trace — the in-memory equivalent of a rollback.
func (s *Store) Apply(ctx context.Context, workspaceID string, fn func(context.Context, store.Tx) error) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	if _, ok := s.workspaces[workspaceID]; !ok {
		return fmt.Errorf("apply: workspace %q: %w", workspaceID, store.ErrNotFound)
	}
	staged := s.bucket(workspaceID).copy()

	tx := &memTx{store: s, workspaceID: workspaceID, d: staged}
	if err := fn(ctx, tx); err != nil {
		return err
	}
	s.data[workspaceID] = staged
	return nil
}

func (d *workspaceData) copy() *workspaceData {
	c := &workspaceData{
		tasks:           copyMap(d.tasks),
		taskAssignees:   copyNested(d.taskAssignees),
		labels:          copyMap(d.labels),
		taskLabels:      copyNested(d.taskLabels),
		checklistItems:  copyMap(d.checklistItems),
		taskFiles:       copyNested(d.taskFiles),
		taskChanges:     copyMap(d.taskChanges),
		taskTests:       copyMap(d.taskTests),
		pullRequests:    copyMap(d.pullRequests),
		threads:         copyMap(d.threads),
		participants:    copyNested(d.participants),
		contexts:        copyNested(d.contexts),
		chatConfigs:     copyMap(d.chatConfigs),
		threadReads:     copyNested(d.threadReads),
		messages:        copyMap(d.messages),
		events:          append([]*domain.Event(nil), d.events...),
		reviewDecisions: copyMap(d.reviewDecisions),
		agentRuns:       copyMap(d.agentRuns),
		summaries:       copyMap(d.summaries),
		attention:       copyMap(d.attention),
		oplog:           append([]domain.Op(nil), d.oplog...),
		opsByID:         make(map[string]int, len(d.opsByID)),
		seq:             d.seq,
		taskSeq:         d.taskSeq,
		prNumber:        d.prNumber,
	}
	for k, v := range d.opsByID {
		c.opsByID[k] = v
	}
	return c
}

func copyMap[V any](in map[string]*V) map[string]*V {
	out := make(map[string]*V, len(in))
	for k, v := range in {
		out[k] = v
	}
	return out
}

func copyNested[V any](in map[string]map[string]*V) map[string]map[string]*V {
	out := make(map[string]map[string]*V, len(in))
	for k, inner := range in {
		out[k] = copyMap(inner)
	}
	return out
}

// memTx implements store.Tx against a staged workspaceData. The store's write lock is
// held for its whole lifetime, so it never locks anything itself.
type memTx struct {
	store       *Store
	workspaceID string
	d           *workspaceData
}

var _ store.Tx = (*memTx)(nil)

// --- oplog and events ------------------------------------------------------------

func (t *memTx) OpByID(_ context.Context, opID string) (*domain.Op, error) {
	idx, ok := t.d.opsByID[opID]
	if !ok {
		return nil, fmt.Errorf("op %q: %w", opID, store.ErrNotFound)
	}
	op := t.d.oplog[idx]
	return &op, nil
}

func (t *memTx) AppendOp(_ context.Context, op *domain.Op) (int64, error) {
	if _, exists := t.d.opsByID[op.ID]; exists {
		return 0, fmt.Errorf("append op %q: %w", op.ID, store.ErrConflict)
	}
	t.d.seq++
	op.Seq = t.d.seq
	t.d.opsByID[op.ID] = len(t.d.oplog)
	t.d.oplog = append(t.d.oplog, *op)
	return op.Seq, nil
}

func (t *memTx) AppendEvent(_ context.Context, e *domain.Event) error {
	t.d.events = append(t.d.events, clone(e))
	return nil
}

// --- authorization context -------------------------------------------------------

func (t *memTx) Workspace(_ context.Context) (*domain.Workspace, error) {
	w, ok := t.store.workspaces[t.workspaceID]
	if !ok {
		return nil, fmt.Errorf("workspace %q: %w", t.workspaceID, store.ErrNotFound)
	}
	return clone(w), nil
}

func (t *memTx) Org(_ context.Context) (*domain.Organization, error) {
	w, ok := t.store.workspaces[t.workspaceID]
	if !ok {
		return nil, fmt.Errorf("workspace %q: %w", t.workspaceID, store.ErrNotFound)
	}
	o, ok := t.store.orgs[w.OrgID]
	if !ok {
		return nil, fmt.Errorf("org %q: %w", w.OrgID, store.ErrNotFound)
	}
	return clone(o), nil
}

func (t *memTx) OrgRole(_ context.Context, userID string) (domain.OrgRole, bool, error) {
	w, ok := t.store.workspaces[t.workspaceID]
	if !ok {
		return "", false, fmt.Errorf("workspace %q: %w", t.workspaceID, store.ErrNotFound)
	}
	m, ok := t.store.orgMembers[w.OrgID][userID]
	if !ok {
		return "", false, nil
	}
	return m.Role, true, nil
}

func (t *memTx) WorkspaceRole(_ context.Context, userID string) (domain.OrgRole, bool, error) {
	m, ok := t.store.wsMembers[t.workspaceID][userID]
	if !ok {
		return "", false, nil
	}
	return m.Role, true, nil
}

func (t *memTx) ActorExists(ctx context.Context, actorID string, kind domain.ActorKind) (bool, error) {
	w, ok := t.store.workspaces[t.workspaceID]
	if !ok {
		return false, fmt.Errorf("workspace %q: %w", t.workspaceID, store.ErrNotFound)
	}
	switch kind {
	case domain.ActorUser:
		_, ok := t.store.orgMembers[w.OrgID][actorID]
		return ok, nil
	case domain.ActorAgent:
		a, ok := t.store.agents[actorID]
		return ok && a.OrgID == w.OrgID, nil
	}
	return false, nil
}

func (t *memTx) ActorName(_ context.Context, actorID string, kind domain.ActorKind) (string, error) {
	switch kind {
	case domain.ActorUser:
		if u, ok := t.store.users[actorID]; ok {
			return u.Name, nil
		}
	case domain.ActorAgent:
		if a, ok := t.store.agents[actorID]; ok {
			if a.Label != nil && *a.Label != "" {
				return a.Name + " — " + *a.Label, nil
			}
			return a.Name, nil
		}
	}
	return actorID, nil
}

// --- tasks -------------------------------------------------------------------------

func (t *memTx) GetTask(_ context.Context, id string) (*domain.Task, error) {
	task, ok := t.d.tasks[id]
	if !ok {
		return nil, fmt.Errorf("task %q: %w", id, store.ErrNotFound)
	}
	return clone(task), nil
}

func (t *memTx) TaskIDsByBranch(_ context.Context, branch string) ([]string, error) {
	var ids []string
	for id, task := range t.d.tasks {
		if task.Branch != nil && *task.Branch == branch {
			ids = append(ids, id)
		}
	}
	return ids, nil
}

func (t *memTx) PutTask(_ context.Context, task *domain.Task) error {
	t.d.tasks[task.ID] = clone(task)
	if task.Seq > t.d.taskSeq {
		t.d.taskSeq = task.Seq
	}
	return nil
}

func (t *memTx) NextTaskSeq(_ context.Context) (int, error) {
	t.d.taskSeq++
	return t.d.taskSeq, nil
}

func (t *memTx) GetTaskAssignee(_ context.Context, taskID, actorID string) (*domain.TaskAssignee, error) {
	a, ok := t.d.taskAssignees[taskID][actorID]
	if !ok {
		return nil, fmt.Errorf("assignee %s/%s: %w", taskID, actorID, store.ErrNotFound)
	}
	return clone(a), nil
}

func (t *memTx) PutTaskAssignee(_ context.Context, a *domain.TaskAssignee) error {
	inner, ok := t.d.taskAssignees[a.TaskID]
	if !ok {
		inner = map[string]*domain.TaskAssignee{}
	} else {
		inner = copyMap(inner)
	}
	inner[a.ActorID] = clone(a)
	t.d.taskAssignees[a.TaskID] = inner
	return nil
}

func (t *memTx) DeleteTaskAssignee(_ context.Context, taskID, actorID string) error {
	inner, ok := t.d.taskAssignees[taskID]
	if !ok {
		return nil
	}
	inner = copyMap(inner)
	delete(inner, actorID)
	t.d.taskAssignees[taskID] = inner
	return nil
}

func (t *memTx) GetTaskFile(_ context.Context, taskID, filePath string) (*domain.TaskFile, error) {
	f, ok := t.d.taskFiles[taskID][filePath]
	if !ok {
		return nil, fmt.Errorf("task file %s/%s: %w", taskID, filePath, store.ErrNotFound)
	}
	return clone(f), nil
}

func (t *memTx) PutTaskFile(_ context.Context, f *domain.TaskFile) error {
	inner, ok := t.d.taskFiles[f.TaskID]
	if !ok {
		inner = map[string]*domain.TaskFile{}
	} else {
		inner = copyMap(inner)
	}
	inner[f.FilePath] = clone(f)
	t.d.taskFiles[f.TaskID] = inner
	return nil
}

func (t *memTx) DeleteTaskFile(_ context.Context, taskID, filePath string) error {
	inner, ok := t.d.taskFiles[taskID]
	if !ok {
		return nil
	}
	inner = copyMap(inner)
	delete(inner, filePath)
	t.d.taskFiles[taskID] = inner
	return nil
}

// --- labels ---------------------------------------------------------------------------

func (t *memTx) GetLabel(_ context.Context, id string) (*domain.Label, error) {
	l, ok := t.d.labels[id]
	if !ok {
		return nil, fmt.Errorf("label %q: %w", id, store.ErrNotFound)
	}
	return clone(l), nil
}

func (t *memTx) LabelByName(_ context.Context, name string) (*domain.Label, error) {
	for _, l := range t.d.labels {
		if strings.EqualFold(l.Name, name) {
			return clone(l), nil
		}
	}
	return nil, fmt.Errorf("label named %q: %w", name, store.ErrNotFound)
}

func (t *memTx) CountLabels(_ context.Context) (int, error) {
	return len(t.d.labels), nil
}

func (t *memTx) PutLabel(_ context.Context, l *domain.Label) error {
	c := clone(l)
	c.WorkspaceID = t.workspaceID
	t.d.labels[l.ID] = c
	return nil
}

func (t *memTx) DeleteLabel(_ context.Context, id string) error {
	delete(t.d.labels, id)
	for taskID, inner := range t.d.taskLabels {
		if _, ok := inner[id]; !ok {
			continue
		}
		inner = copyMap(inner)
		delete(inner, id)
		t.d.taskLabels[taskID] = inner
	}
	return nil
}

func (t *memTx) GetTaskLabel(_ context.Context, taskID, labelID string) (*domain.TaskLabel, error) {
	tl, ok := t.d.taskLabels[taskID][labelID]
	if !ok {
		return nil, fmt.Errorf("task label %s/%s: %w", taskID, labelID, store.ErrNotFound)
	}
	return clone(tl), nil
}

func (t *memTx) PutTaskLabel(_ context.Context, tl *domain.TaskLabel) error {
	if _, ok := t.d.labels[tl.LabelID]; !ok {
		return fmt.Errorf("label %q: %w", tl.LabelID, store.ErrNotFound)
	}
	inner, ok := t.d.taskLabels[tl.TaskID]
	if !ok {
		inner = map[string]*domain.TaskLabel{}
	} else {
		inner = copyMap(inner)
	}
	inner[tl.LabelID] = clone(tl)
	t.d.taskLabels[tl.TaskID] = inner
	return nil
}

func (t *memTx) DeleteTaskLabel(_ context.Context, taskID, labelID string) error {
	inner, ok := t.d.taskLabels[taskID]
	if !ok {
		return nil
	}
	inner = copyMap(inner)
	delete(inner, labelID)
	t.d.taskLabels[taskID] = inner
	return nil
}

// --- checklist ----------------------------------------------------------------------

func (t *memTx) GetChecklistItem(_ context.Context, id string) (*domain.ChecklistItem, error) {
	item, ok := t.d.checklistItems[id]
	if !ok {
		return nil, fmt.Errorf("checklist item %q: %w", id, store.ErrNotFound)
	}
	return clone(item), nil
}

func (t *memTx) PutChecklistItem(_ context.Context, item *domain.ChecklistItem) error {
	t.d.checklistItems[item.ID] = clone(item)
	return nil
}

func (t *memTx) DeleteChecklistItem(_ context.Context, id string) error {
	delete(t.d.checklistItems, id)
	return nil
}

func (t *memTx) CountChecklistItems(_ context.Context, taskID string) (int, error) {
	n := 0
	for _, item := range t.d.checklistItems {
		if item.TaskID == taskID {
			n++
		}
	}
	return n, nil
}

// --- threads --------------------------------------------------------------------------

func (t *memTx) GetThread(_ context.Context, id string) (*domain.Thread, error) {
	th, ok := t.d.threads[id]
	if !ok {
		return nil, fmt.Errorf("thread %q: %w", id, store.ErrNotFound)
	}
	return clone(th), nil
}

func (t *memTx) GetThreadBySubject(_ context.Context, kind domain.ThreadKind, subjectID *string) (*domain.Thread, error) {
	for _, th := range t.d.threads {
		if th.Kind != kind {
			continue
		}
		if (th.SubjectID == nil) != (subjectID == nil) {
			continue
		}
		if th.SubjectID == nil || *th.SubjectID == *subjectID {
			return clone(th), nil
		}
	}
	return nil, fmt.Errorf("thread %s/%v: %w", kind, domain.Deref(subjectID), store.ErrNotFound)
}

func (t *memTx) PutThread(_ context.Context, th *domain.Thread) error {
	t.d.threads[th.ID] = clone(th)
	return nil
}

func (t *memTx) GetThreadParticipant(_ context.Context, threadID, actorID string) (*domain.ThreadParticipant, error) {
	p, ok := t.d.participants[threadID][actorID]
	if !ok {
		return nil, fmt.Errorf("participant %s/%s: %w", threadID, actorID, store.ErrNotFound)
	}
	return clone(p), nil
}

func (t *memTx) PutThreadParticipant(_ context.Context, p *domain.ThreadParticipant) error {
	inner, ok := t.d.participants[p.ThreadID]
	if !ok {
		inner = map[string]*domain.ThreadParticipant{}
	} else {
		inner = copyMap(inner)
	}
	inner[p.ActorID] = clone(p)
	t.d.participants[p.ThreadID] = inner
	return nil
}

func (t *memTx) DeleteThreadParticipant(_ context.Context, threadID, actorID string) error {
	inner, ok := t.d.participants[threadID]
	if !ok {
		return nil
	}
	inner = copyMap(inner)
	delete(inner, actorID)
	t.d.participants[threadID] = inner
	return nil
}

func (t *memTx) PutThreadContext(_ context.Context, c *domain.ThreadContext) error {
	inner, ok := t.d.contexts[c.ThreadID]
	if !ok {
		inner = map[string]*domain.ThreadContext{}
	} else {
		inner = copyMap(inner)
	}
	inner[contextKey(c.Kind, c.Value)] = clone(c)
	t.d.contexts[c.ThreadID] = inner
	return nil
}

func (t *memTx) DeleteThreadContext(_ context.Context, threadID string, kind domain.ContextKind, value string) error {
	inner, ok := t.d.contexts[threadID]
	if !ok {
		return nil
	}
	inner = copyMap(inner)
	delete(inner, contextKey(kind, value))
	t.d.contexts[threadID] = inner
	return nil
}

func (t *memTx) GetChatConfig(_ context.Context, threadID string) (*domain.ChatConfig, error) {
	c, ok := t.d.chatConfigs[threadID]
	if !ok {
		return nil, fmt.Errorf("chat config %q: %w", threadID, store.ErrNotFound)
	}
	return clone(c), nil
}

func (t *memTx) PutChatConfig(_ context.Context, c *domain.ChatConfig) error {
	t.d.chatConfigs[c.ThreadID] = clone(c)
	return nil
}

func (t *memTx) PutThreadRead(_ context.Context, r *domain.ThreadRead) error {
	inner, ok := t.d.threadReads[r.ThreadID]
	if !ok {
		inner = map[string]*domain.ThreadRead{}
	} else {
		inner = copyMap(inner)
	}
	inner[r.UserID] = clone(r)
	t.d.threadReads[r.ThreadID] = inner
	return nil
}

// --- messages ----------------------------------------------------------------------------

func (t *memTx) GetMessage(_ context.Context, id string) (*domain.Message, error) {
	m, ok := t.d.messages[id]
	if !ok {
		return nil, fmt.Errorf("message %q: %w", id, store.ErrNotFound)
	}
	return clone(m), nil
}

func (t *memTx) PutMessage(_ context.Context, m *domain.Message) error {
	t.d.messages[m.ID] = clone(m)
	return nil
}

// --- review decisions ----------------------------------------------------------------------

func (t *memTx) PutReviewDecision(_ context.Context, d *domain.ReviewDecision) error {
	t.d.reviewDecisions[d.ID] = clone(d)
	return nil
}

// --- agent runs -----------------------------------------------------------------------------

func (t *memTx) GetAgentRun(_ context.Context, id string) (*domain.AgentRun, error) {
	r, ok := t.d.agentRuns[id]
	if !ok {
		return nil, fmt.Errorf("agent run %q: %w", id, store.ErrNotFound)
	}
	return cloneAgentRun(r), nil
}

func (t *memTx) PutAgentRun(_ context.Context, r *domain.AgentRun) error {
	t.d.agentRuns[r.ID] = cloneAgentRun(r)
	return nil
}

// cloneAgentRun also copies the diffstat slice, which clone alone would share.
func cloneAgentRun(r *domain.AgentRun) *domain.AgentRun {
	c := clone(r)
	if r.Diffstat != nil {
		c.Diffstat = append([]domain.DiffstatEntry(nil), r.Diffstat...)
	}
	return c
}

// --- pull requests -----------------------------------------------------------------------

func (t *memTx) GetPullRequest(_ context.Context, id string) (*domain.PullRequest, error) {
	pr, ok := t.d.pullRequests[id]
	if !ok {
		return nil, fmt.Errorf("pull request %q: %w", id, store.ErrNotFound)
	}
	return clone(pr), nil
}

func (t *memTx) PullRequestsByTask(_ context.Context, taskID string) ([]domain.PullRequest, error) {
	out := []domain.PullRequest{}
	for _, pr := range t.d.pullRequests {
		if pr.TaskID != nil && *pr.TaskID == taskID {
			out = append(out, *clone(pr))
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Number > out[j].Number })
	return out, nil
}

func (t *memTx) OpenPullRequestsByBranch(_ context.Context, branch string) ([]domain.PullRequest, error) {
	out := []domain.PullRequest{}
	for _, pr := range t.d.pullRequests {
		if pr.Branch == branch && (pr.State == domain.PrOpen || pr.State == domain.PrDraft) {
			out = append(out, *clone(pr))
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Number < out[j].Number })
	return out, nil
}

func (t *memTx) NextPullRequestNumber(_ context.Context) (int, error) {
	t.d.prNumber++
	return t.d.prNumber, nil
}

func (t *memTx) PutPullRequest(_ context.Context, pr *domain.PullRequest) error {
	t.d.pullRequests[pr.ID] = clone(pr)
	if pr.Number > t.d.prNumber {
		t.d.prNumber = pr.Number
	}
	return nil
}

// --- derived summaries -------------------------------------------------------------------------

func (t *memTx) PutTaskChange(_ context.Context, c *domain.TaskChange) error {
	t.d.taskChanges[c.ID] = clone(c)
	return nil
}

func (t *memTx) PutTaskTest(_ context.Context, tt *domain.TaskTest) error {
	t.d.taskTests[tt.ID] = clone(tt)
	return nil
}

func (t *memTx) ListThreadParticipants(_ context.Context, threadID string) ([]domain.ThreadParticipant, error) {
	out := []domain.ThreadParticipant{}
	for _, p := range t.d.participants[threadID] {
		out = append(out, *clone(p))
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i].CreatedAt.Before(out[j].CreatedAt) || (out[i].CreatedAt.Equal(out[j].CreatedAt) && out[i].ActorID < out[j].ActorID)
	})
	return out, nil
}

func (t *memTx) GroupThreadsWithParticipant(_ context.Context, actorID string) ([]string, error) {
	var out []string
	for id, th := range t.d.threads {
		if th.Kind != domain.ThreadChat || th.Title == nil {
			continue
		}
		if _, ok := t.d.participants[id][actorID]; ok {
			out = append(out, id)
		}
	}
	sort.Strings(out)
	return out, nil
}

func (t *memTx) DeleteThread(_ context.Context, threadID string) error {
	delete(t.d.threads, threadID)
	delete(t.d.participants, threadID)
	delete(t.d.contexts, threadID)
	delete(t.d.chatConfigs, threadID)
	delete(t.d.threadReads, threadID)
	for id, m := range t.d.messages {
		if m.ThreadID == threadID {
			delete(t.d.messages, id)
		}
	}
	for id, r := range t.d.agentRuns {
		if r.ThreadID != nil && *r.ThreadID == threadID {
			c := *r
			c.ThreadID = nil
			t.d.agentRuns[id] = &c
		}
	}
	return nil
}

// RemoveWorkspaceMember writes the store-level membership maps directly (Apply holds the
// lock); it is not staged, so callers run it last.
func (t *memTx) RemoveWorkspaceMember(_ context.Context, userID string) error {
	s := t.store
	if inner, ok := s.wsMembers[t.workspaceID]; ok {
		delete(inner, userID)
	}
	orgID := s.workspaces[t.workspaceID].OrgID
	for wsID, ws := range s.workspaces {
		if ws.OrgID != orgID {
			continue
		}
		if _, ok := s.wsMembers[wsID][userID]; ok {
			return nil
		}
	}
	if inner, ok := s.orgMembers[orgID]; ok {
		delete(inner, userID)
	}
	return nil
}
