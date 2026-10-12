package memstore

import (
	"context"
	"fmt"
	"sort"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/store"
)

// Snapshot builds the viewer's readable state. Thread-shaped data is filtered by
// domain.CanSeeThread; everything hanging off an invisible thread (participants,
// contexts, config, messages, reads) is dropped with it.
func (s *Store) Snapshot(_ context.Context, workspaceID, viewerID string) (*domain.Snapshot, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	ws, ok := s.workspaces[workspaceID]
	if !ok {
		return nil, fmt.Errorf("snapshot: workspace %q: %w", workspaceID, store.ErrNotFound)
	}
	org, ok := s.orgs[ws.OrgID]
	if !ok {
		return nil, fmt.Errorf("snapshot: org %q: %w", ws.OrgID, store.ErrNotFound)
	}
	d := s.data[workspaceID]
	if d == nil {
		d = newWorkspaceData()
	}

	viewer := s.viewerLocked(ws, org, viewerID)

	snap := &domain.Snapshot{
		Seq:                d.seq,
		Workspace:          clone(ws),
		Org:                clone(org),
		Users:              []domain.User{},
		Agents:             []domain.Agent{},
		Tasks:              []domain.Task{},
		TaskAssignees:      []domain.TaskAssignee{},
		Labels:             []domain.Label{},
		TaskLabels:         []domain.TaskLabel{},
		ChecklistItems:     []domain.ChecklistItem{},
		TaskFiles:          []domain.TaskFile{},
		TaskChanges:        []domain.TaskChange{},
		TaskTests:          []domain.TaskTest{},
		PullRequests:       []domain.PullRequest{},
		Threads:            []domain.Thread{},
		ThreadParticipants: []domain.ThreadParticipant{},
		ThreadContexts:     []domain.ThreadContext{},
		ChatConfigs:        []domain.ChatConfig{},
		Messages:           []domain.Message{},
		ThreadReads:        []domain.ThreadRead{},
		Events:             []domain.Event{},
		ReviewDecisions:    []domain.ReviewDecision{},
		Integrations:       []domain.Integration{},
	}

	// Directory: every user who is a member of the workspace's org, plus that org's agents.
	for userID := range s.orgMembers[ws.OrgID] {
		if u, ok := s.users[userID]; ok {
			snap.Users = append(snap.Users, *u)
		}
	}
	sort.Slice(snap.Users, func(i, j int) bool { return snap.Users[i].ID < snap.Users[j].ID })

	for _, a := range s.agents {
		if a.OrgID == ws.OrgID {
			snap.Agents = append(snap.Agents, *a)
		}
	}
	sortByCreated(snap.Agents, func(a domain.Agent) (int64, string) { return a.CreatedAt.UnixNano(), a.ID })

	for _, i := range s.integrations {
		if i.OrgID == ws.OrgID {
			snap.Integrations = append(snap.Integrations, *i)
		}
	}
	sortByCreated(snap.Integrations, func(i domain.Integration) (int64, string) { return i.CreatedAt.UnixNano(), i.ID })

	// Tasks and their satellites. Tasks are not access controlled beyond workspace
	// membership; only threads carry a visibility rule.
	for _, t := range d.tasks {
		snap.Tasks = append(snap.Tasks, *t)
	}
	sort.Slice(snap.Tasks, func(i, j int) bool { return snap.Tasks[i].Seq < snap.Tasks[j].Seq })

	for _, byActor := range d.taskAssignees {
		for _, a := range byActor {
			snap.TaskAssignees = append(snap.TaskAssignees, *a)
		}
	}
	sort.Slice(snap.TaskAssignees, func(i, j int) bool {
		if snap.TaskAssignees[i].TaskID != snap.TaskAssignees[j].TaskID {
			return snap.TaskAssignees[i].TaskID < snap.TaskAssignees[j].TaskID
		}
		return snap.TaskAssignees[i].ActorID < snap.TaskAssignees[j].ActorID
	})

	for _, l := range d.labels {
		snap.Labels = append(snap.Labels, *l)
	}
	sortByCreated(snap.Labels, func(l domain.Label) (int64, string) { return l.CreatedAt.UnixNano(), l.ID })

	for _, byLabel := range d.taskLabels {
		for _, tl := range byLabel {
			snap.TaskLabels = append(snap.TaskLabels, *tl)
		}
	}
	sort.Slice(snap.TaskLabels, func(i, j int) bool {
		if snap.TaskLabels[i].TaskID != snap.TaskLabels[j].TaskID {
			return snap.TaskLabels[i].TaskID < snap.TaskLabels[j].TaskID
		}
		return snap.TaskLabels[i].LabelID < snap.TaskLabels[j].LabelID
	})

	for _, item := range d.checklistItems {
		snap.ChecklistItems = append(snap.ChecklistItems, *item)
	}
	sort.Slice(snap.ChecklistItems, func(i, j int) bool {
		if snap.ChecklistItems[i].TaskID != snap.ChecklistItems[j].TaskID {
			return snap.ChecklistItems[i].TaskID < snap.ChecklistItems[j].TaskID
		}
		return snap.ChecklistItems[i].Position < snap.ChecklistItems[j].Position
	})

	for _, byPath := range d.taskFiles {
		for _, f := range byPath {
			snap.TaskFiles = append(snap.TaskFiles, *f)
		}
	}
	sort.Slice(snap.TaskFiles, func(i, j int) bool {
		if snap.TaskFiles[i].TaskID != snap.TaskFiles[j].TaskID {
			return snap.TaskFiles[i].TaskID < snap.TaskFiles[j].TaskID
		}
		return snap.TaskFiles[i].FilePath < snap.TaskFiles[j].FilePath
	})

	for _, c := range d.taskChanges {
		snap.TaskChanges = append(snap.TaskChanges, *c)
	}
	sort.Slice(snap.TaskChanges, func(i, j int) bool { return snap.TaskChanges[i].ID < snap.TaskChanges[j].ID })

	for _, t := range d.taskTests {
		snap.TaskTests = append(snap.TaskTests, *t)
	}
	sort.Slice(snap.TaskTests, func(i, j int) bool { return snap.TaskTests[i].ID < snap.TaskTests[j].ID })

	for _, pr := range d.pullRequests {
		snap.PullRequests = append(snap.PullRequests, *pr)
	}
	sort.Slice(snap.PullRequests, func(i, j int) bool { return snap.PullRequests[i].Number < snap.PullRequests[j].Number })

	// Threads: the privacy boundary.
	visible := map[string]bool{}
	for id, t := range d.threads {
		_, isParticipant := d.participants[id][viewerID]
		if !domain.CanSeeThread(t, viewer, isParticipant) {
			continue
		}
		visible[id] = true
		snap.Threads = append(snap.Threads, *t)
	}
	sort.Slice(snap.Threads, func(i, j int) bool { return snap.Threads[i].ID < snap.Threads[j].ID })

	for threadID, byActor := range d.participants {
		if !visible[threadID] {
			continue
		}
		for _, p := range byActor {
			snap.ThreadParticipants = append(snap.ThreadParticipants, *p)
		}
	}
	sort.Slice(snap.ThreadParticipants, func(i, j int) bool {
		if snap.ThreadParticipants[i].ThreadID != snap.ThreadParticipants[j].ThreadID {
			return snap.ThreadParticipants[i].ThreadID < snap.ThreadParticipants[j].ThreadID
		}
		return snap.ThreadParticipants[i].ActorID < snap.ThreadParticipants[j].ActorID
	})

	for threadID, byKey := range d.contexts {
		if !visible[threadID] {
			continue
		}
		for _, c := range byKey {
			snap.ThreadContexts = append(snap.ThreadContexts, *c)
		}
	}
	sort.Slice(snap.ThreadContexts, func(i, j int) bool {
		if snap.ThreadContexts[i].ThreadID != snap.ThreadContexts[j].ThreadID {
			return snap.ThreadContexts[i].ThreadID < snap.ThreadContexts[j].ThreadID
		}
		return snap.ThreadContexts[i].Value < snap.ThreadContexts[j].Value
	})

	for threadID, c := range d.chatConfigs {
		if visible[threadID] {
			snap.ChatConfigs = append(snap.ChatConfigs, *c)
		}
	}
	sort.Slice(snap.ChatConfigs, func(i, j int) bool { return snap.ChatConfigs[i].ThreadID < snap.ChatConfigs[j].ThreadID })

	for _, m := range d.messages {
		if visible[m.ThreadID] {
			snap.Messages = append(snap.Messages, *m)
		}
	}
	sort.Slice(snap.Messages, func(i, j int) bool {
		if !snap.Messages[i].CreatedAt.Equal(snap.Messages[j].CreatedAt) {
			return snap.Messages[i].CreatedAt.Before(snap.Messages[j].CreatedAt)
		}
		return snap.Messages[i].ID < snap.Messages[j].ID
	})

	// Read marks are per user; a client only ever needs its own.
	for threadID, byUser := range d.threadReads {
		if !visible[threadID] {
			continue
		}
		if r, ok := byUser[viewerID]; ok {
			snap.ThreadReads = append(snap.ThreadReads, *r)
		}
	}
	sort.Slice(snap.ThreadReads, func(i, j int) bool { return snap.ThreadReads[i].ThreadID < snap.ThreadReads[j].ThreadID })

	for _, e := range d.events {
		snap.Events = append(snap.Events, *e)
	}
	sort.Slice(snap.Events, func(i, j int) bool {
		if !snap.Events[i].CreatedAt.Equal(snap.Events[j].CreatedAt) {
			return snap.Events[i].CreatedAt.After(snap.Events[j].CreatedAt)
		}
		return snap.Events[i].ID < snap.Events[j].ID
	})

	for _, rd := range d.reviewDecisions {
		snap.ReviewDecisions = append(snap.ReviewDecisions, *rd)
	}
	sort.Slice(snap.ReviewDecisions, func(i, j int) bool { return snap.ReviewDecisions[i].ID < snap.ReviewDecisions[j].ID })

	return snap, nil
}

// viewerLocked assembles the visibility inputs. Callers must hold at least the read lock.
func (s *Store) viewerLocked(ws *domain.Workspace, org *domain.Organization, userID string) domain.ThreadViewer {
	v := domain.ThreadViewer{UserID: userID, LicenseKind: org.LicenseKind}
	if _, ok := s.wsMembers[ws.ID][userID]; ok {
		v.WorkspaceMember = true
	}
	if om, ok := s.orgMembers[ws.OrgID][userID]; ok {
		v.OrgHasMembership = true
		v.OrgRole = om.Role
	}
	return v
}

func (s *Store) ListOps(_ context.Context, workspaceID string, since int64, limit int) ([]domain.Op, bool, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	if _, ok := s.workspaces[workspaceID]; !ok {
		return nil, false, fmt.Errorf("list ops: workspace %q: %w", workspaceID, store.ErrNotFound)
	}
	d := s.data[workspaceID]
	if d == nil {
		return []domain.Op{}, false, nil
	}
	if limit <= 0 {
		limit = 500
	}

	out := make([]domain.Op, 0, limit)
	hasMore := false
	for _, op := range d.oplog {
		if op.Seq <= since {
			continue
		}
		if len(out) == limit {
			hasMore = true
			break
		}
		out = append(out, op)
	}
	return out, hasMore, nil
}

func (s *Store) HeadSeq(_ context.Context, workspaceID string) (int64, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if _, ok := s.workspaces[workspaceID]; !ok {
		return 0, fmt.Errorf("head seq: workspace %q: %w", workspaceID, store.ErrNotFound)
	}
	if d := s.data[workspaceID]; d != nil {
		return d.seq, nil
	}
	return 0, nil
}

// OldestSeq is 0 for the memstore because it never trims the oplog: a gap is always
// replayable and the hub never needs to ask a client to resync.
func (s *Store) OldestSeq(_ context.Context, workspaceID string) (int64, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if _, ok := s.workspaces[workspaceID]; !ok {
		return 0, fmt.Errorf("oldest seq: workspace %q: %w", workspaceID, store.ErrNotFound)
	}
	d := s.data[workspaceID]
	if d == nil || len(d.oplog) == 0 {
		return 0, nil
	}
	return d.oplog[0].Seq - 1, nil
}

// sortByCreated orders a slice by (createdAt, id) so snapshots are deterministic.
func sortByCreated[T any](items []T, key func(T) (int64, string)) {
	sort.Slice(items, func(i, j int) bool {
		ti, idi := key(items[i])
		tj, idj := key(items[j])
		if ti != tj {
			return ti < tj
		}
		return idi < idj
	})
}
