package summaries

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"reflect"
	"strings"
	"time"

	"github.com/frannpineroo/teamup/server/internal/crypto"
	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/store"
)

// Generic reasons for the agent signals the model left out of needsAttention.
var missingReasons = map[domain.AttentionKind]string{
	domain.AttentionAgentWaiting: "Agent is waiting for input",
	domain.AttentionAgentBlocked: "Agent exited with an error",
}

type Deps struct {
	Store    store.Store
	Provider Summarizer
	SendCode bool
	Log      *slog.Logger
	Now      func() time.Time
	OnSaved  func(workspaceID string, s domain.Summary) // set by Tarea 5
}

// Service regenerates summaries. It does not schedule: callers decide when.
type Service struct {
	d Deps
}

func NewService(d Deps) *Service {
	if d.Log == nil {
		d.Log = slog.Default()
	}
	if d.Now == nil {
		d.Now = time.Now
	}
	return &Service{d: d}
}

// Outcome is what a regeneration changed in the stored summary.
type Outcome struct {
	// StatusChanged: the status differs from the stored one (or nothing was stored).
	StatusChanged bool
	// ContentChanged: a generated version now exists whose headline or bullets differ
	// from the stored one, or none was generated before.
	ContentChanged bool
}

// Regenerate builds the input, skips the model when the hash matches, validates and saves.
// A provider failure is saved as status failed and is not returned as an error.
func (s *Service) Regenerate(ctx context.Context, workspaceID string, key store.SummaryKey) (Outcome, error) {
	now := s.d.Now()
	prev, err := s.d.Store.GetSummary(ctx, workspaceID, key)
	if errors.Is(err, store.ErrNotFound) {
		prev, err = nil, nil
	}
	if err != nil {
		return Outcome{}, err
	}
	b, err := newBuilder(ctx, s.d.Store, workspaceID, s.d.SendCode, now)
	if err != nil {
		return Outcome{}, err
	}

	var in *built
	switch key.Scope {
	case domain.SummaryScopeTeam:
		if key.SubjectID != workspaceID {
			return Outcome{}, fmt.Errorf("%w: team %q", ErrUnknownSubject, key.SubjectID)
		}
		if in, err = b.team(ctx); err != nil {
			return Outcome{}, err
		}
		if in == nil {
			// No activity: no call; close what is still open and clear a stale mark,
			// keeping whatever version exists.
			if err := s.resolveAttention(ctx, workspaceID, now); err != nil {
				return Outcome{}, err
			}
			if prev == nil || prev.Status == domain.SummaryFresh {
				return Outcome{}, nil
			}
			next := *prev
			next.Status, next.DirtyAt, next.Error = domain.SummaryFresh, nil, nil
			return s.save(ctx, prev, &next)
		}
	case domain.SummaryScopeAgent, domain.SummaryScopeBranch:
		if in, err = b.subject(ctx, key, prev); err != nil {
			return Outcome{}, err
		}
	default:
		return Outcome{}, fmt.Errorf("summaries: unknown scope %q", key.Scope)
	}

	if prev != nil && prev.InputHash != nil && *prev.InputHash == in.hash {
		next := *prev
		next.Status, next.DirtyAt, next.Error, next.SourceSeq = domain.SummaryFresh, nil, nil, in.lastSeq
		return s.save(ctx, prev, &next)
	}

	res, err := s.d.Provider.Summarize(ctx, Request{Scope: key.Scope, Input: in.body, Schema: OutputSchema(key.Scope)})
	if err != nil {
		return s.fail(ctx, workspaceID, key, prev, err)
	}
	var out Output
	if err := json.Unmarshal(res.Output, &out); err != nil {
		return s.fail(ctx, workspaceID, key, prev, fmt.Errorf("summaries: decode output: %w", err))
	}
	v := newValidator(b.facts, b.runs)
	bullets, items := v.validate(s.d.Log, workspaceID, key, out)
	if strings.TrimSpace(out.Headline) == "" {
		return s.fail(ctx, workspaceID, key, prev, errors.New("summaries: output has no headline"))
	}

	if key.Scope == domain.SummaryScopeTeam {
		attention, err := attentionItems(workspaceID, items, b.signals, now)
		if err != nil {
			return Outcome{}, err
		}
		if err := s.d.Store.ReplaceOpenAttention(ctx, workspaceID, attention, now); err != nil {
			return Outcome{}, err
		}
	}

	next, err := base(workspaceID, key, prev)
	if err != nil {
		return Outcome{}, err
	}
	next.Headline, next.Bullets, next.Status = out.Headline, bullets, domain.SummaryFresh
	next.InputHash, next.SourceSeq, next.DirtyAt = domain.Ptr(in.hash), in.lastSeq, nil
	next.Model, next.TokensIn, next.TokensOut = domain.Ptr(res.Model), res.TokensIn, res.TokensOut
	next.Error, next.GeneratedAt = nil, domain.Ptr(now)
	return s.save(ctx, prev, next)
}

// fail saves the summary as failed with the error, keeping the last good version and
// leaving its input unconsumed.
func (s *Service) fail(ctx context.Context, ws string, key store.SummaryKey, prev *domain.Summary, cause error) (Outcome, error) {
	s.d.Log.Warn("summary: generation failed", "workspace", ws, "scope", key.Scope, "subject", key.SubjectID, "error", cause)
	next, err := base(ws, key, prev)
	if err != nil {
		return Outcome{}, err
	}
	next.Status, next.Error, next.DirtyAt = domain.SummaryFailed, domain.Ptr(cause.Error()), nil
	return s.save(ctx, prev, next)
}

func (s *Service) save(ctx context.Context, prev, next *domain.Summary) (Outcome, error) {
	if err := s.d.Store.PutSummary(ctx, next); err != nil {
		return Outcome{}, err
	}
	o := Outcome{StatusChanged: prev == nil || prev.Status != next.Status}
	if next.GeneratedAt != nil {
		o.ContentChanged = prev == nil || prev.GeneratedAt == nil || prev.Headline != next.Headline ||
			!sameBullets(prev.Bullets, next.Bullets)
	}
	if (o.StatusChanged || o.ContentChanged) && s.d.OnSaved != nil {
		s.d.OnSaved(next.WorkspaceID, *next)
	}
	return o, nil
}

func (s *Service) resolveAttention(ctx context.Context, ws string, now time.Time) error {
	open, err := s.d.Store.ListOpenAttention(ctx, ws)
	if err != nil || len(open) == 0 {
		return err
	}
	return s.d.Store.ReplaceOpenAttention(ctx, ws, nil, now)
}

// base is a copy of prev, or a new empty summary for key.
func base(ws string, key store.SummaryKey, prev *domain.Summary) (*domain.Summary, error) {
	if prev != nil {
		c := *prev
		return &c, nil
	}
	id, err := crypto.RandomID("sum")
	if err != nil {
		return nil, err
	}
	return &domain.Summary{ID: id, WorkspaceID: ws, Scope: key.Scope, SubjectID: key.SubjectID}, nil
}

func sameBullets(a, b []domain.SummaryBullet) bool {
	if len(a) == 0 && len(b) == 0 {
		return true
	}
	return reflect.DeepEqual(a, b)
}

// attentionItems turns the validated model items into the open set, adding a generic
// high item for every agent_waiting or agent_blocked signal the model left out.
func attentionItems(ws string, items []AttentionOut, signals []Signal, now time.Time) ([]domain.AttentionItem, error) {
	var out []domain.AttentionItem
	seen := map[string]bool{}
	add := func(kind domain.AttentionKind, reason string, sev domain.Severity, src domain.SummarySource) error {
		k := string(kind) + "|" + string(src.Type) + "|" + src.ID
		if seen[k] {
			return nil
		}
		seen[k] = true
		id, err := crypto.RandomID("att")
		if err != nil {
			return err
		}
		out = append(out, domain.AttentionItem{ID: id, WorkspaceID: ws, Kind: kind, Reason: reason, Source: src,
			Severity: sev, CreatedAt: now})
		return nil
	}
	for _, it := range items {
		if err := add(it.Kind, it.Reason, it.Severity, it.Source); err != nil {
			return nil, err
		}
	}
	for _, sig := range signals {
		if reason, ok := missingReasons[sig.Kind]; ok {
			if err := add(sig.Kind, reason, domain.SeverityHigh, sig.Source); err != nil {
				return nil, err
			}
		}
	}
	return out, nil
}
