package pgstore

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/frannpineroo/teamup/server/internal/crypto"
	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/store"
)

const summaryCols = `id, workspace_id, scope, subject_id, headline, content, status, input_hash, source_seq,
	dirty_at, model, tokens_in, tokens_out, error, generated_at`

type summaryContent struct {
	Bullets []domain.SummaryBullet `json:"bullets"`
}

func scanSummary(r scanner) (*domain.Summary, error) {
	var s domain.Summary
	var content []byte
	err := r.Scan(&s.ID, &s.WorkspaceID, &s.Scope, &s.SubjectID, &s.Headline, &content, &s.Status, &s.InputHash,
		&s.SourceSeq, &s.DirtyAt, &s.Model, &s.TokensIn, &s.TokensOut, &s.Error, &s.GeneratedAt)
	if err != nil {
		return nil, err
	}
	var c summaryContent
	if err := json.Unmarshal(content, &c); err != nil {
		return nil, fmt.Errorf("summary %q content: %w", s.ID, err)
	}
	s.Bullets = c.Bullets
	return &s, nil
}

func (s *Store) GetSummary(ctx context.Context, workspaceID string, key store.SummaryKey) (*domain.Summary, error) {
	sum, err := scanSummary(s.pool.QueryRow(ctx, `select `+summaryCols+` from summaries
		where workspace_id = $1 and scope = $2 and subject_id = $3`, workspaceID, key.Scope, key.SubjectID))
	if err != nil {
		return nil, wrap(err, "summary %s %q", key.Scope, key.SubjectID)
	}
	return sum, nil
}

func (s *Store) PutSummary(ctx context.Context, sum *domain.Summary) error {
	bullets := sum.Bullets
	if bullets == nil {
		bullets = []domain.SummaryBullet{}
	}
	content, err := json.Marshal(summaryContent{Bullets: bullets})
	if err != nil {
		return err
	}
	_, err = s.pool.Exec(ctx, `insert into summaries (`+summaryCols+`)
		values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
		on conflict (workspace_id, scope, subject_id) do update set headline = excluded.headline,
			content = excluded.content, status = excluded.status, input_hash = excluded.input_hash,
			source_seq = excluded.source_seq, dirty_at = excluded.dirty_at, model = excluded.model,
			tokens_in = excluded.tokens_in, tokens_out = excluded.tokens_out, error = excluded.error,
			generated_at = excluded.generated_at`,
		sum.ID, sum.WorkspaceID, sum.Scope, sum.SubjectID, sum.Headline, content, sum.Status, sum.InputHash,
		sum.SourceSeq, sum.DirtyAt, sum.Model, sum.TokensIn, sum.TokensOut, sum.Error, sum.GeneratedAt)
	return wrap(err, "put summary %s %q", sum.Scope, sum.SubjectID)
}

func (s *Store) querySummaries(ctx context.Context, where string, args ...any) ([]domain.Summary, error) {
	rows, err := s.pool.Query(ctx, `select `+summaryCols+` from summaries `+where+` order by workspace_id, scope, subject_id`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []domain.Summary
	for rows.Next() {
		sum, err := scanSummary(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *sum)
	}
	return out, rows.Err()
}

func (s *Store) ListSummaries(ctx context.Context, workspaceID string) ([]domain.Summary, error) {
	out, err := s.querySummaries(ctx, `where workspace_id = $1`, workspaceID)
	return out, wrap(err, "list summaries %q", workspaceID)
}

func (s *Store) ListStaleSummaries(ctx context.Context) ([]domain.Summary, error) {
	out, err := s.querySummaries(ctx, `where status = 'stale'`)
	return out, wrap(err, "list stale summaries")
}

func (s *Store) MarkSummariesStale(ctx context.Context, workspaceID string, keys []store.SummaryKey, at time.Time) ([]store.SummaryKey, error) {
	var changed []store.SummaryKey
	err := pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		changed = nil
		for _, k := range keys {
			id, err := crypto.RandomID("sum")
			if err != nil {
				return err
			}
			// prev reads the row as it was before this statement: null when missing.
			var prev *string
			if err := tx.QueryRow(ctx, `with prev as (
					select status from summaries where workspace_id = $2 and scope = $3 and subject_id = $4
				), up as (
					insert into summaries (id, workspace_id, scope, subject_id, headline, content, status, dirty_at)
					values ($1, $2, $3, $4, '', '{"bullets":[]}', 'stale', $5)
					on conflict (workspace_id, scope, subject_id) do update set status = 'stale',
						dirty_at = coalesce(summaries.dirty_at, excluded.dirty_at)
					returning 1
				)
				select (select status from prev) from up`,
				id, workspaceID, k.Scope, k.SubjectID, at).Scan(&prev); err != nil {
				return wrap(err, "mark summary stale %s %q", k.Scope, k.SubjectID)
			}
			if prev == nil || *prev != string(domain.SummaryStale) {
				changed = append(changed, k)
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return changed, nil
}

const attentionCols = `id, workspace_id, kind, reason, source_type, source_id, severity, created_at, resolved_at`

func (s *Store) ListOpenAttention(ctx context.Context, workspaceID string) ([]domain.AttentionItem, error) {
	rows, err := s.pool.Query(ctx, `select `+attentionCols+` from attention_items
		where workspace_id = $1 and resolved_at is null
		order by case severity when 'high' then 3 when 'medium' then 2 else 1 end desc, created_at, id`, workspaceID)
	if err != nil {
		return nil, wrap(err, "list open attention %q", workspaceID)
	}
	defer rows.Close()
	var out []domain.AttentionItem
	for rows.Next() {
		var it domain.AttentionItem
		if err := rows.Scan(&it.ID, &it.WorkspaceID, &it.Kind, &it.Reason, &it.Source.Type, &it.Source.ID,
			&it.Severity, &it.CreatedAt, &it.ResolvedAt); err != nil {
			return nil, wrap(err, "list open attention %q", workspaceID)
		}
		out = append(out, it)
	}
	return out, wrap(rows.Err(), "list open attention %q", workspaceID)
}

func (s *Store) ReplaceOpenAttention(ctx context.Context, workspaceID string, items []domain.AttentionItem, now time.Time) error {
	return pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		// Serialise replacements per workspace.
		var lock string
		if err := tx.QueryRow(ctx, `select id from workspaces where id = $1 for update`, workspaceID).Scan(&lock); err != nil {
			return wrap(err, "replace open attention: workspace %q", workspaceID)
		}
		var kinds, types, ids []string
		for _, it := range items {
			kinds = append(kinds, string(it.Kind))
			types = append(types, string(it.Source.Type))
			ids = append(ids, it.Source.ID)
			if _, err := tx.Exec(ctx, `insert into attention_items (`+attentionCols+`)
				values ($1, $2, $3, $4, $5, $6, $7, $8, null)
				on conflict (workspace_id, kind, source_type, source_id) where resolved_at is null
				do update set reason = excluded.reason, severity = excluded.severity`,
				it.ID, workspaceID, it.Kind, it.Reason, it.Source.Type, it.Source.ID, it.Severity, it.CreatedAt); err != nil {
				return wrap(err, "replace open attention: item %q", it.ID)
			}
		}
		_, err := tx.Exec(ctx, `update attention_items set resolved_at = $2
			where workspace_id = $1 and resolved_at is null
			and (kind, source_type, source_id) not in (select * from unnest($3::text[], $4::text[], $5::text[]))`,
			workspaceID, now, kinds, types, ids)
		return wrap(err, "replace open attention: resolve %q", workspaceID)
	})
}

func (s *Store) ListAgentRuns(ctx context.Context, workspaceID string) ([]domain.AgentRun, error) {
	rows, err := s.pool.Query(ctx, `select `+agentRunCols+` from agent_runs where workspace_id = $1 order by created_at, id`, workspaceID)
	if err != nil {
		return nil, wrap(err, "list agent runs %q", workspaceID)
	}
	defer rows.Close()
	var out []domain.AgentRun
	for rows.Next() {
		r, err := scanAgentRun(rows)
		if err != nil {
			return nil, wrap(err, "list agent runs %q", workspaceID)
		}
		out = append(out, *r)
	}
	return out, wrap(rows.Err(), "list agent runs %q", workspaceID)
}

func (s *Store) SummaryFacts(ctx context.Context, workspaceID string) (*store.SummaryFacts, error) {
	if err := s.requireWorkspace(ctx, "summary facts", workspaceID); err != nil {
		return nil, err
	}
	f := &store.SummaryFacts{}
	var err error
	step := func(name string, fn func() error) {
		if err == nil {
			if e := fn(); e != nil {
				err = wrap(e, "summary facts: %s", name)
			}
		}
	}
	step("tasks", func() (e error) {
		f.Tasks, e = list(ctx, s.pool, scanTask, `select `+taskCols+` from tasks where workspace_id = $1 order by seq`, workspaceID)
		return
	})
	step("checklist items", func() (e error) {
		f.ChecklistItems, e = list(ctx, s.pool, func(r scanner) (*domain.ChecklistItem, error) {
			var c domain.ChecklistItem
			return &c, r.Scan(&c.ID, &c.TaskID, &c.Text, &c.Done, &c.Position, &c.CreatedAt, &c.UpdatedAt)
		}, `select c.id, c.task_id, c.text, c.done, c.position, c.created_at, c.updated_at from task_checklist_items c
			join tasks t on t.id = c.task_id where t.workspace_id = $1 order by c.task_id, c.position`, workspaceID)
		return
	})
	step("pull requests", func() (e error) {
		f.PullRequests, e = list(ctx, s.pool, scanPullRequest, `select `+prCols+`
			from pull_requests where workspace_id = $1 order by number`, workspaceID)
		return
	})
	step("review decisions", func() (e error) {
		f.ReviewDecisions, e = list(ctx, s.pool, func(r scanner) (*domain.ReviewDecision, error) {
			var d domain.ReviewDecision
			return &d, r.Scan(&d.ID, &d.WorkspaceID, &d.PrID, &d.FilePath, &d.CommitSha, &d.Decision, &d.ActorID, &d.Note, &d.CreatedAt)
		}, `select id, workspace_id, pr_id, file_path, commit_sha, decision, actor_id, note, created_at
			from review_decisions where workspace_id = $1 order by id`, workspaceID)
		return
	})
	step("task threads", func() (e error) {
		f.TaskThreads, e = list(ctx, s.pool, scanThread, `select `+threadCols+` from threads
			where workspace_id = $1 and kind = 'task' and visibility in ('team', 'org') order by id`, workspaceID)
		return
	})
	step("task messages", func() (e error) {
		f.TaskMessages, e = list(ctx, s.pool, scanMessage, `select `+prefixed("m", messageCols)+` from messages m
			join threads th on th.id = m.thread_id where th.workspace_id = $1 and th.kind = 'task'
			and th.visibility in ('team', 'org')
			order by m.created_at, m.id`, workspaceID)
		return
	})
	if err != nil {
		return nil, err
	}
	return f, nil
}
