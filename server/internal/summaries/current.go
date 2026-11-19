package summaries

import (
	"sort"
	"time"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/store"
)

// How long a finished run and an idle branch stay current.
const (
	runCurrentFor    = 24 * time.Hour
	branchCurrentFor = 7 * 24 * time.Hour
)

// CurrentSet holds the subjects whose summaries are current ("vigentes"): the ones the
// team input and the card show. Stored summaries of other subjects stay stored.
type CurrentSet struct {
	runs     map[string]bool
	branches map[string]bool
}

// Current computes the current subjects at now. A run is current while running, paused
// or failed, or within 24 h of finishing. A branch is current with an open task or open
// pull request, or with any activity of its tasks, pull requests, reviews or runs within
// 7 days.
func Current(runs []domain.AgentRun, f *store.SummaryFacts, now time.Time) CurrentSet {
	c := CurrentSet{runs: map[string]bool{}, branches: map[string]bool{}}
	last := map[string]time.Time{}
	bump := func(branch string, at time.Time) {
		if branch != "" && at.After(last[branch]) {
			last[branch] = at
		}
	}
	for _, r := range runs {
		finished := r.UpdatedAt
		if r.FinishedAt != nil {
			finished = *r.FinishedAt
		}
		switch r.Status {
		case domain.RunRunning, domain.RunPaused, domain.RunFailed:
			c.runs[r.ID] = true
		default:
			c.runs[r.ID] = now.Sub(finished) <= runCurrentFor
		}
		b := domain.Deref(r.Branch)
		bump(b, runSince(r))
		bump(b, finished)
	}
	activity := taskActivity(f)
	for _, t := range f.Tasks {
		b := domain.Deref(t.Branch)
		if b != "" && t.Status != domain.TaskCompleted {
			c.branches[b] = true
		}
		bump(b, activity[t.ID])
	}
	prBranch := map[string]string{}
	for _, pr := range f.PullRequests {
		prBranch[pr.ID] = pr.Branch
		if pr.State == domain.PrOpen || pr.State == domain.PrDraft {
			c.branches[pr.Branch] = true
		}
		bump(pr.Branch, pr.UpdatedAt)
	}
	for _, d := range f.ReviewDecisions {
		bump(prBranch[domain.Deref(d.PrID)], d.CreatedAt)
	}
	for b, at := range last {
		if now.Sub(at) <= branchCurrentFor {
			c.branches[b] = true
		}
	}
	return c
}

// Has reports whether the agent or branch summary for key is current. Other scopes are
// always current.
func (c CurrentSet) Has(key store.SummaryKey) bool {
	switch key.Scope {
	case domain.SummaryScopeAgent:
		return c.runs[key.SubjectID]
	case domain.SummaryScopeBranch:
		return c.branches[key.SubjectID]
	}
	return true
}

// Keys returns the keys of every current agent and branch summary, ordered by scope and
// then subject id so callers act on them deterministically.
func (c CurrentSet) Keys() []store.SummaryKey {
	var keys []store.SummaryKey
	for id, ok := range c.runs {
		if ok {
			keys = append(keys, store.SummaryKey{Scope: domain.SummaryScopeAgent, SubjectID: id})
		}
	}
	for b, ok := range c.branches {
		if ok {
			keys = append(keys, store.SummaryKey{Scope: domain.SummaryScopeBranch, SubjectID: b})
		}
	}
	sort.Slice(keys, func(i, j int) bool {
		if keys[i].Scope != keys[j].Scope {
			return keys[i].Scope < keys[j].Scope
		}
		return keys[i].SubjectID < keys[j].SubjectID
	})
	return keys
}
