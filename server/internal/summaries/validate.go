package summaries

import (
	"log/slog"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/store"
)

// validator knows which sources exist in the workspace. Messages count only in team or
// org task threads, the only threads summaries read.
type validator struct {
	ids      map[domain.SourceType]map[string]bool
	branches map[string]bool
}

func newValidator(f *store.SummaryFacts, runs []domain.AgentRun) *validator {
	v := &validator{ids: map[domain.SourceType]map[string]bool{
		domain.SourceTask: {}, domain.SourcePr: {}, domain.SourceMessage: {}, domain.SourceAgentRun: {},
	}, branches: map[string]bool{}}
	for _, t := range f.Tasks {
		v.ids[domain.SourceTask][t.ID] = true
		if b := domain.Deref(t.Branch); b != "" {
			v.branches[b] = true
		}
	}
	for _, pr := range f.PullRequests {
		v.ids[domain.SourcePr][pr.ID] = true
		v.branches[pr.Branch] = true
	}
	for _, m := range f.TaskMessages {
		v.ids[domain.SourceMessage][m.ID] = true
	}
	for _, r := range runs {
		v.ids[domain.SourceAgentRun][r.ID] = true
		if b := domain.Deref(r.Branch); b != "" {
			v.branches[b] = true
		}
	}
	return v
}

// known reports whether src has a valid type and names something in the workspace. A
// branch exists when a task, pull request or agent run names it.
func (v *validator) known(src domain.SummarySource) bool {
	if !src.Type.Valid() {
		return false
	}
	if src.Type == domain.SourceBranch {
		return v.branches[src.ID]
	}
	return v.ids[src.Type][src.ID]
}

// validate drops the bullets and attention items whose source, type, kind or severity is
// unknown, logging each one.
func (v *validator) validate(log *slog.Logger, ws string, key store.SummaryKey, out Output) ([]domain.SummaryBullet, []AttentionOut) {
	drop := func(src domain.SummarySource) {
		log.Warn("summary: dropped item", "workspace", ws, "scope", key.Scope, "subject", key.SubjectID,
			"source", string(src.Type)+":"+src.ID)
	}
	bullets := []domain.SummaryBullet{}
	for _, b := range out.Bullets {
		if !v.known(b.Source) {
			drop(b.Source)
			continue
		}
		bullets = append(bullets, b)
	}
	var items []AttentionOut
	if key.Scope == domain.SummaryScopeTeam {
		for _, it := range out.NeedsAttention {
			if !it.Kind.Valid() || !it.Severity.Valid() || !v.known(it.Source) {
				drop(it.Source)
				continue
			}
			items = append(items, it)
		}
	}
	return bullets, items
}
