package memstore

import (
	"context"
	"fmt"
	"sort"
	"time"

	"github.com/frannpineroo/teamup/server/internal/crypto"
	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/store"
)

func summaryKey(scope domain.SummaryScope, subjectID string) string {
	return string(scope) + "|" + subjectID
}

// cloneSummary also copies the bullets slice, which clone alone would share.
func cloneSummary(s *domain.Summary) *domain.Summary {
	c := clone(s)
	if s.Bullets != nil {
		c.Bullets = append([]domain.SummaryBullet(nil), s.Bullets...)
	}
	return c
}

func sortSummaries(list []domain.Summary) {
	sort.Slice(list, func(i, j int) bool {
		a, b := list[i], list[j]
		if a.WorkspaceID != b.WorkspaceID {
			return a.WorkspaceID < b.WorkspaceID
		}
		if a.Scope != b.Scope {
			return a.Scope < b.Scope
		}
		return a.SubjectID < b.SubjectID
	})
}

func (s *Store) GetSummary(_ context.Context, workspaceID string, key store.SummaryKey) (*domain.Summary, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if d := s.data[workspaceID]; d != nil {
		if sum, ok := d.summaries[summaryKey(key.Scope, key.SubjectID)]; ok {
			return cloneSummary(sum), nil
		}
	}
	return nil, fmt.Errorf("summary %s %q: %w", key.Scope, key.SubjectID, store.ErrNotFound)
}

func (s *Store) PutSummary(_ context.Context, sum *domain.Summary) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.workspaces[sum.WorkspaceID]; !ok {
		return fmt.Errorf("put summary: workspace %q: %w", sum.WorkspaceID, store.ErrNotFound)
	}
	d := s.bucket(sum.WorkspaceID)
	k := summaryKey(sum.Scope, sum.SubjectID)
	c := cloneSummary(sum)
	if old, ok := d.summaries[k]; ok {
		c.ID = old.ID
	}
	d.summaries[k] = c
	return nil
}

func (s *Store) ListSummaries(_ context.Context, workspaceID string) ([]domain.Summary, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	var out []domain.Summary
	if d := s.data[workspaceID]; d != nil {
		for _, sum := range d.summaries {
			out = append(out, *cloneSummary(sum))
		}
	}
	sortSummaries(out)
	return out, nil
}

func (s *Store) MarkSummariesStale(_ context.Context, workspaceID string, keys []store.SummaryKey, at time.Time) ([]store.SummaryKey, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.workspaces[workspaceID]; !ok {
		return nil, fmt.Errorf("mark summaries stale: workspace %q: %w", workspaceID, store.ErrNotFound)
	}
	d := s.bucket(workspaceID)
	var changed []store.SummaryKey
	for _, key := range keys {
		k := summaryKey(key.Scope, key.SubjectID)
		sum, ok := d.summaries[k]
		if !ok {
			id, err := crypto.RandomID("sum")
			if err != nil {
				return nil, err
			}
			sum = &domain.Summary{ID: id, WorkspaceID: workspaceID, Scope: key.Scope, SubjectID: key.SubjectID}
			d.summaries[k] = sum
		}
		if sum.Status != domain.SummaryStale {
			changed = append(changed, key)
		}
		sum.Status = domain.SummaryStale
		if sum.DirtyAt == nil {
			sum.DirtyAt = domain.Ptr(at)
		}
	}
	return changed, nil
}

func (s *Store) ListStaleSummaries(_ context.Context) ([]domain.Summary, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	var out []domain.Summary
	for _, d := range s.data {
		for _, sum := range d.summaries {
			if sum.Status == domain.SummaryStale {
				out = append(out, *cloneSummary(sum))
			}
		}
	}
	sortSummaries(out)
	return out, nil
}

func severityRank(v domain.Severity) int {
	switch v {
	case domain.SeverityHigh:
		return 3
	case domain.SeverityMedium:
		return 2
	}
	return 1
}

func attentionKey(kind domain.AttentionKind, src domain.SummarySource) string {
	return string(kind) + "|" + string(src.Type) + "|" + src.ID
}

func (s *Store) ListOpenAttention(_ context.Context, workspaceID string) ([]domain.AttentionItem, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	var out []domain.AttentionItem
	if d := s.data[workspaceID]; d != nil {
		for _, it := range d.attention {
			if it.ResolvedAt == nil {
				out = append(out, *clone(it))
			}
		}
	}
	sort.Slice(out, func(i, j int) bool {
		a, b := out[i], out[j]
		if ra, rb := severityRank(a.Severity), severityRank(b.Severity); ra != rb {
			return ra > rb
		}
		if !a.CreatedAt.Equal(b.CreatedAt) {
			return a.CreatedAt.Before(b.CreatedAt)
		}
		return a.ID < b.ID
	})
	return out, nil
}

func (s *Store) ReplaceOpenAttention(_ context.Context, workspaceID string, items []domain.AttentionItem, now time.Time) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.workspaces[workspaceID]; !ok {
		return fmt.Errorf("replace open attention: workspace %q: %w", workspaceID, store.ErrNotFound)
	}
	d := s.bucket(workspaceID)
	open := map[string]*domain.AttentionItem{}
	for _, it := range d.attention {
		if it.ResolvedAt == nil {
			open[attentionKey(it.Kind, it.Source)] = it
		}
	}
	keep := map[string]bool{}
	for _, in := range items {
		k := attentionKey(in.Kind, in.Source)
		keep[k] = true
		if cur, ok := open[k]; ok {
			cur.Reason = in.Reason
			cur.Severity = in.Severity
			continue
		}
		c := in
		c.WorkspaceID = workspaceID
		c.ResolvedAt = nil
		d.attention[c.ID] = &c
	}
	for k, it := range open {
		if !keep[k] {
			it.ResolvedAt = domain.Ptr(now)
		}
	}
	return nil
}

func (s *Store) ListAgentRuns(_ context.Context, workspaceID string) ([]domain.AgentRun, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	var out []domain.AgentRun
	if d := s.data[workspaceID]; d != nil {
		for _, r := range d.agentRuns {
			out = append(out, *cloneAgentRun(r))
		}
	}
	sort.Slice(out, func(i, j int) bool {
		if !out[i].CreatedAt.Equal(out[j].CreatedAt) {
			return out[i].CreatedAt.Before(out[j].CreatedAt)
		}
		return out[i].ID < out[j].ID
	})
	return out, nil
}

func (s *Store) SummaryFacts(_ context.Context, workspaceID string) (*store.SummaryFacts, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if _, ok := s.workspaces[workspaceID]; !ok {
		return nil, fmt.Errorf("summary facts: workspace %q: %w", workspaceID, store.ErrNotFound)
	}
	f := &store.SummaryFacts{}
	d := s.data[workspaceID]
	if d == nil {
		return f, nil
	}
	for _, t := range d.tasks {
		f.Tasks = append(f.Tasks, *t)
	}
	sort.Slice(f.Tasks, func(i, j int) bool { return f.Tasks[i].Seq < f.Tasks[j].Seq })
	for _, c := range d.checklistItems {
		f.ChecklistItems = append(f.ChecklistItems, *c)
	}
	sort.Slice(f.ChecklistItems, func(i, j int) bool {
		if f.ChecklistItems[i].TaskID != f.ChecklistItems[j].TaskID {
			return f.ChecklistItems[i].TaskID < f.ChecklistItems[j].TaskID
		}
		return f.ChecklistItems[i].Position < f.ChecklistItems[j].Position
	})
	for _, pr := range d.pullRequests {
		f.PullRequests = append(f.PullRequests, *pr)
	}
	sort.Slice(f.PullRequests, func(i, j int) bool { return f.PullRequests[i].Number < f.PullRequests[j].Number })
	for _, rd := range d.reviewDecisions {
		f.ReviewDecisions = append(f.ReviewDecisions, *rd)
	}
	sort.Slice(f.ReviewDecisions, func(i, j int) bool { return f.ReviewDecisions[i].ID < f.ReviewDecisions[j].ID })
	taskThread := map[string]bool{}
	for id, th := range d.threads {
		if th.Kind == domain.ThreadTask && th.Visibility != domain.VisibilityPrivate {
			taskThread[id] = true
			f.TaskThreads = append(f.TaskThreads, *th)
		}
	}
	sort.Slice(f.TaskThreads, func(i, j int) bool { return f.TaskThreads[i].ID < f.TaskThreads[j].ID })
	for _, m := range d.messages {
		if taskThread[m.ThreadID] {
			f.TaskMessages = append(f.TaskMessages, *m)
		}
	}
	sort.Slice(f.TaskMessages, func(i, j int) bool {
		if !f.TaskMessages[i].CreatedAt.Equal(f.TaskMessages[j].CreatedAt) {
			return f.TaskMessages[i].CreatedAt.Before(f.TaskMessages[j].CreatedAt)
		}
		return f.TaskMessages[i].ID < f.TaskMessages[j].ID
	})
	return f, nil
}
