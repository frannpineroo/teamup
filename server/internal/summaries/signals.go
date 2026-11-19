package summaries

import (
	"context"
	"sort"
	"time"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/store"
)

// Thresholds of the deterministic signals. They are constants, not configuration.
const (
	agentWaitingAfter = 2 * time.Minute
	prUnreviewedAfter = 24 * time.Hour
	taskStalledAfter  = 3 * 24 * time.Hour
)

// Signal is a fact the server computes so the model does not have to guess it.
type Signal struct {
	Kind   domain.AttentionKind `json:"kind"`
	Source domain.SummarySource `json:"source"`
	Since  time.Time            `json:"since"`
}

// Signals computes the workspace's signals at now.
func Signals(ctx context.Context, st store.Store, workspaceID string, now time.Time) ([]Signal, error) {
	runs, err := st.ListAgentRuns(ctx, workspaceID)
	if err != nil {
		return nil, err
	}
	f, err := st.SummaryFacts(ctx, workspaceID)
	if err != nil {
		return nil, err
	}
	return signalsFrom(runs, f, now), nil
}

// runSince is when a run entered its current state, as far as the run records it.
func runSince(r domain.AgentRun) time.Time {
	if r.LastActivityAt != nil {
		return *r.LastActivityAt
	}
	return r.UpdatedAt
}

func signalsFrom(runs []domain.AgentRun, f *store.SummaryFacts, now time.Time) []Signal {
	var out []Signal
	for _, r := range runs {
		src := domain.SummarySource{Type: domain.SourceAgentRun, ID: r.ID}
		since := runSince(r)
		switch {
		case r.Status == domain.RunPaused && now.Sub(since) > agentWaitingAfter:
			out = append(out, Signal{Kind: domain.AttentionAgentWaiting, Source: src, Since: since})
		case r.Status == domain.RunFailed:
			out = append(out, Signal{Kind: domain.AttentionAgentBlocked, Source: src, Since: since})
		}
	}

	reviewed := map[string]bool{}
	for _, d := range f.ReviewDecisions {
		if d.PrID != nil {
			reviewed[*d.PrID] = true
		}
	}
	for _, pr := range f.PullRequests {
		if pr.State == domain.PrOpen && !reviewed[pr.ID] && now.Sub(pr.CreatedAt) > prUnreviewedAfter {
			out = append(out, Signal{Kind: domain.AttentionPrUnreviewed,
				Source: domain.SummarySource{Type: domain.SourcePr, ID: pr.ID}, Since: pr.CreatedAt})
		}
	}

	last := taskActivity(f)
	for _, t := range f.Tasks {
		if (t.Status == domain.TaskInProgress || t.Status == domain.TaskReview) && now.Sub(last[t.ID]) > taskStalledAfter {
			out = append(out, Signal{Kind: domain.AttentionTaskStalled,
				Source: domain.SummarySource{Type: domain.SourceTask, ID: t.ID}, Since: last[t.ID]})
		}
	}

	sort.Slice(out, func(i, j int) bool {
		if out[i].Kind != out[j].Kind {
			return out[i].Kind < out[j].Kind
		}
		if out[i].Source.Type != out[j].Source.Type {
			return out[i].Source.Type < out[j].Source.Type
		}
		return out[i].Source.ID < out[j].Source.ID
	})
	return out
}

// taskActivity is each task's last activity: the newest of its own update, its checklist
// and the messages of its thread, the entities task, checklist and message ops write.
func taskActivity(f *store.SummaryFacts) map[string]time.Time {
	last := map[string]time.Time{}
	bump := func(taskID string, at time.Time) {
		if at.After(last[taskID]) {
			last[taskID] = at
		}
	}
	for _, t := range f.Tasks {
		bump(t.ID, t.UpdatedAt)
	}
	for _, c := range f.ChecklistItems {
		bump(c.TaskID, c.UpdatedAt)
	}
	threadTask := map[string]string{}
	for _, th := range f.TaskThreads {
		if th.SubjectID != nil {
			threadTask[th.ID] = *th.SubjectID
		}
	}
	for _, m := range f.TaskMessages {
		if task, ok := threadTask[m.ThreadID]; ok {
			bump(task, m.CreatedAt)
		}
	}
	return last
}

// nextSignalAt is the earliest time after now at which a signal that is not raised yet
// crosses its threshold, if nothing else changes; ok is false when none will.
func nextSignalAt(runs []domain.AgentRun, f *store.SummaryFacts, now time.Time) (next time.Time, ok bool) {
	consider := func(at time.Time) {
		if at.Before(now) {
			return // already crossed: raised, or past and not this signal's state
		}
		if !ok || at.Before(next) {
			next, ok = at, true
		}
	}
	for _, r := range runs {
		if r.Status == domain.RunPaused {
			consider(runSince(r).Add(agentWaitingAfter))
		}
	}
	reviewed := map[string]bool{}
	for _, d := range f.ReviewDecisions {
		if d.PrID != nil {
			reviewed[*d.PrID] = true
		}
	}
	for _, pr := range f.PullRequests {
		if pr.State == domain.PrOpen && !reviewed[pr.ID] {
			consider(pr.CreatedAt.Add(prUnreviewedAfter))
		}
	}
	last := taskActivity(f)
	for _, t := range f.Tasks {
		if t.Status == domain.TaskInProgress || t.Status == domain.TaskReview {
			consider(last[t.ID].Add(taskStalledAfter))
		}
	}
	return next, ok
}
