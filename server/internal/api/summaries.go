package api

import (
	"errors"
	"net/http"
	"net/url"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/store"
)

type summaryBody struct {
	Scope       domain.SummaryScope    `json:"scope"`
	SubjectID   string                 `json:"subjectId"`
	Headline    string                 `json:"headline"`
	Bullets     []domain.SummaryBullet `json:"bullets"`
	Status      domain.SummaryStatus   `json:"status"`
	GeneratedAt *string                `json:"generatedAt"`
	Model       *string                `json:"model"`
}

type attentionBody struct {
	Kind      domain.AttentionKind `json:"kind"`
	Reason    string               `json:"reason"`
	Severity  domain.Severity      `json:"severity"`
	Source    domain.SummarySource `json:"source"`
	CreatedAt string               `json:"createdAt"`
}

func formatTime(t *time.Time) *string {
	if t == nil {
		return nil
	}
	v := t.UTC().Format(time.RFC3339)
	return &v
}

// toSummaryBody maps a stored summary to its wire form. A summary that was never
// generated has no content, and bullets are never null.
func toSummaryBody(s domain.Summary) summaryBody {
	b := summaryBody{Scope: s.Scope, SubjectID: s.SubjectID, Status: s.Status,
		GeneratedAt: formatTime(s.GeneratedAt), Model: s.Model, Bullets: []domain.SummaryBullet{}}
	if s.GeneratedAt != nil {
		b.Headline = s.Headline
		if s.Bullets != nil {
			b.Bullets = s.Bullets
		}
	}
	return b
}

// SummaryFrame is the WS frame announcing that a summary changed; the client refetches.
func SummaryFrame(s domain.Summary) map[string]any {
	var gen any
	if g := formatTime(s.GeneratedAt); g != nil {
		gen = *g
	}
	return map[string]any{"type": "summary", "scope": s.Scope, "subjectId": s.SubjectID,
		"status": s.Status, "generatedAt": gen}
}

func (s *Server) handleSummaries(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	if _, ok := s.workspaceAccess(w, r, id); !ok {
		return
	}
	out := struct {
		Enabled   bool            `json:"enabled"`
		Team      *summaryBody    `json:"team"`
		Attention []attentionBody `json:"attention"`
		Branches  []summaryBody   `json:"branches"`
		Agents    []summaryBody   `json:"agents"`
	}{Enabled: s.summaries, Attention: []attentionBody{}, Branches: []summaryBody{}, Agents: []summaryBody{}}
	if !s.summaries {
		writeJSON(w, http.StatusOK, out)
		return
	}
	list, err := s.store.ListSummaries(r.Context(), id)
	if err != nil {
		s.internal(w, r, err)
		return
	}
	for _, sum := range list {
		b := toSummaryBody(sum)
		switch sum.Scope {
		case domain.SummaryScopeTeam:
			if sum.SubjectID == id {
				out.Team = &b
			}
		case domain.SummaryScopeBranch:
			out.Branches = append(out.Branches, b)
		case domain.SummaryScopeAgent:
			out.Agents = append(out.Agents, b)
		}
	}
	items, err := s.store.ListOpenAttention(r.Context(), id)
	if err != nil {
		s.internal(w, r, err)
		return
	}
	for _, it := range items {
		out.Attention = append(out.Attention, attentionBody{Kind: it.Kind, Reason: it.Reason,
			Severity: it.Severity, Source: it.Source, CreatedAt: it.CreatedAt.UTC().Format(time.RFC3339)})
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) writeOneSummary(w http.ResponseWriter, r *http.Request, scope domain.SummaryScope, subject func(workspaceID string) string) {
	id := chi.URLParam(r, "id")
	if _, ok := s.workspaceAccess(w, r, id); !ok {
		return
	}
	if !s.summaries {
		writeError(w, http.StatusNotFound, CodeNotFound, "summaries are not enabled")
		return
	}
	sum, err := s.store.GetSummary(r.Context(), id, store.SummaryKey{Scope: scope, SubjectID: subject(id)})
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, CodeNotFound, "summary not found")
		return
	}
	if err != nil {
		s.internal(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, toSummaryBody(*sum))
}

func (s *Server) handleTeamSummary(w http.ResponseWriter, r *http.Request) {
	s.writeOneSummary(w, r, domain.SummaryScopeTeam, func(ws string) string { return ws })
}

func (s *Server) handleAgentSummary(w http.ResponseWriter, r *http.Request) {
	run := chi.URLParam(r, "runId")
	s.writeOneSummary(w, r, domain.SummaryScopeAgent, func(string) string { return run })
}

// handleBranchSummary takes the rest of the path as the branch name, so both feat/sync and
// feat%2Fsync resolve to "feat/sync". chi routes on the raw path when the request has
// escapes, so the wildcard still needs decoding in that case.
func (s *Server) handleBranchSummary(w http.ResponseWriter, r *http.Request) {
	branch := chi.URLParam(r, "*")
	if r.URL.RawPath != "" {
		if dec, err := url.PathUnescape(branch); err == nil {
			branch = dec
		}
	}
	s.writeOneSummary(w, r, domain.SummaryScopeBranch, func(string) string { return branch })
}
