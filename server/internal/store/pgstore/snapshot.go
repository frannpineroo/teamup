package pgstore

import (
	"context"
	"fmt"

	"github.com/jackc/pgx/v5"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/store"
)

// list runs a query and scans every row. It is the read helper for snapshots.
func list[T any](ctx context.Context, q querier, scan func(scanner) (*T, error), sql string, args ...any) ([]T, error) {
	rows, err := q.Query(ctx, sql, args...)
	if err != nil {
		return nil, err
	}
	return collect(rows, scan)
}

// Snapshot reads everything in one REPEATABLE READ transaction, so seq and rows describe
// the same instant. Thread-shaped data is filtered by domain.CanSeeThread in Go, the same
// function the memstore uses, so the privacy rule cannot drift between stores. The
// ordering of every slice matches the memstore.
func (s *Store) Snapshot(ctx context.Context, workspaceID, viewerID string) (*domain.Snapshot, error) {
	var snap *domain.Snapshot
	opts := pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly}
	err := pgx.BeginTxFunc(ctx, s.pool, opts, func(tx pgx.Tx) error {
		ws, err := scanWorkspace(tx.QueryRow(ctx, `select `+workspaceCols+` from workspaces where id = $1`, workspaceID))
		if err != nil {
			return wrap(err, "snapshot: workspace %q", workspaceID)
		}
		org, err := scanOrg(tx.QueryRow(ctx, `select `+orgCols+` from organizations where id = $1`, ws.OrgID))
		if err != nil {
			return wrap(err, "snapshot: org %q", ws.OrgID)
		}

		viewer := domain.ThreadViewer{UserID: viewerID, LicenseKind: org.LicenseKind}
		if err := tx.QueryRow(ctx, `select exists (select 1 from workspace_memberships where workspace_id = $1 and user_id = $2)`,
			workspaceID, viewerID).Scan(&viewer.WorkspaceMember); err != nil {
			return wrap(err, "snapshot: workspace membership")
		}
		var role domain.OrgRole
		err = tx.QueryRow(ctx, `select role from org_memberships where org_id = $1 and user_id = $2`, ws.OrgID, viewerID).Scan(&role)
		switch {
		case err == nil:
			viewer.OrgHasMembership = true
			viewer.OrgRole = role
		case err != pgx.ErrNoRows:
			return wrap(err, "snapshot: org membership")
		}

		snap = &domain.Snapshot{Workspace: ws, Org: org}
		if err := tx.QueryRow(ctx, `select coalesce(max(seq), 0) from oplog where workspace_id = $1`, workspaceID).Scan(&snap.Seq); err != nil {
			return wrap(err, "snapshot: head seq")
		}
		return s.fillSnapshot(ctx, tx, snap, viewer)
	})
	if err != nil {
		return nil, err
	}
	return snap, nil
}

func (s *Store) fillSnapshot(ctx context.Context, tx pgx.Tx, snap *domain.Snapshot, viewer domain.ThreadViewer) error {
	wsID, orgID, viewerID := snap.Workspace.ID, snap.Org.ID, viewer.UserID
	var err error
	step := func(name string, fn func() error) {
		if err == nil {
			if e := fn(); e != nil {
				err = wrap(e, "snapshot: %s", name)
			}
		}
	}

	step("users", func() (e error) {
		snap.Users, e = list(ctx, tx, scanUser, `select `+prefixed("u", userCols)+`
			from org_memberships m join users u on u.id = m.user_id where m.org_id = $1 order by u.id`, orgID)
		return
	})
	step("agents", func() (e error) {
		snap.Agents, e = list(ctx, tx, scanAgent, `select `+agentCols+` from agents where org_id = $1 order by created_at, id`, orgID)
		return
	})
	step("integrations", func() (e error) {
		snap.Integrations, e = list(ctx, tx, scanIntegration, `select `+integrationCols+` from integrations where org_id = $1 order by created_at, id`, orgID)
		return
	})
	step("tasks", func() (e error) {
		snap.Tasks, e = list(ctx, tx, scanTask, `select `+taskCols+` from tasks where workspace_id = $1 order by seq`, wsID)
		return
	})
	step("task assignees", func() (e error) {
		snap.TaskAssignees, e = list(ctx, tx, func(r scanner) (*domain.TaskAssignee, error) {
			var a domain.TaskAssignee
			return &a, r.Scan(&a.TaskID, &a.ActorID, &a.ActorKind, &a.CreatedAt)
		}, `select a.task_id, a.actor_id, a.actor_kind, a.created_at from task_assignees a
			join tasks t on t.id = a.task_id where t.workspace_id = $1 order by a.task_id, a.actor_id`, wsID)
		return
	})
	step("labels", func() (e error) {
		snap.Labels, e = list(ctx, tx, scanLabel, `select `+labelCols+` from labels where workspace_id = $1 order by created_at, id`, wsID)
		return
	})
	step("task labels", func() (e error) {
		snap.TaskLabels, e = list(ctx, tx, func(r scanner) (*domain.TaskLabel, error) {
			var tl domain.TaskLabel
			return &tl, r.Scan(&tl.TaskID, &tl.LabelID, &tl.CreatedAt)
		}, `select l.task_id, l.label_id, l.created_at from task_labels l
			join tasks t on t.id = l.task_id where t.workspace_id = $1 order by l.task_id, l.label_id`, wsID)
		return
	})
	step("checklist items", func() (e error) {
		snap.ChecklistItems, e = list(ctx, tx, func(r scanner) (*domain.ChecklistItem, error) {
			var c domain.ChecklistItem
			return &c, r.Scan(&c.ID, &c.TaskID, &c.Text, &c.Done, &c.Position, &c.CreatedAt, &c.UpdatedAt)
		}, `select c.id, c.task_id, c.text, c.done, c.position, c.created_at, c.updated_at from task_checklist_items c
			join tasks t on t.id = c.task_id where t.workspace_id = $1 order by c.task_id, c.position`, wsID)
		return
	})
	step("task files", func() (e error) {
		snap.TaskFiles, e = list(ctx, tx, func(r scanner) (*domain.TaskFile, error) {
			var f domain.TaskFile
			return &f, r.Scan(&f.TaskID, &f.FilePath, &f.CreatedAt)
		}, `select f.task_id, f.file_path, f.created_at from task_files f
			join tasks t on t.id = f.task_id where t.workspace_id = $1 order by f.task_id, f.file_path`, wsID)
		return
	})
	step("task changes", func() (e error) {
		snap.TaskChanges, e = list(ctx, tx, func(r scanner) (*domain.TaskChange, error) {
			var c domain.TaskChange
			return &c, r.Scan(&c.ID, &c.TaskID, &c.FilePath, &c.Summary, &c.Additions, &c.Deletions)
		}, `select c.id, c.task_id, c.file_path, c.summary, c.additions, c.deletions from task_changes c
			join tasks t on t.id = c.task_id where t.workspace_id = $1 order by c.id`, wsID)
		return
	})
	step("task tests", func() (e error) {
		snap.TaskTests, e = list(ctx, tx, func(r scanner) (*domain.TaskTest, error) {
			var tt domain.TaskTest
			return &tt, r.Scan(&tt.ID, &tt.TaskID, &tt.Name, &tt.Status)
		}, `select x.id, x.task_id, x.name, x.status from task_tests x
			join tasks t on t.id = x.task_id where t.workspace_id = $1 order by x.id`, wsID)
		return
	})
	step("pull requests", func() (e error) {
		snap.PullRequests, e = list(ctx, tx, func(r scanner) (*domain.PullRequest, error) {
			var pr domain.PullRequest
			return &pr, r.Scan(&pr.ID, &pr.WorkspaceID, &pr.Number, &pr.Title, &pr.State, &pr.AuthorID, &pr.TaskID, &pr.CreatedAt, &pr.UpdatedAt)
		}, `select id, workspace_id, number, title, state, author_id, task_id, created_at, updated_at
			from pull_requests where workspace_id = $1 order by number`, wsID)
		return
	})
	if err != nil {
		return err
	}

	// Threads: the privacy boundary.
	threads, err := list(ctx, tx, scanThread, `select `+threadCols+` from threads where workspace_id = $1 order by id`, wsID)
	if err != nil {
		return wrap(err, "snapshot: threads")
	}
	participating := map[string]bool{}
	rows, err := tx.Query(ctx, `select p.thread_id from thread_participants p
		join threads th on th.id = p.thread_id where th.workspace_id = $1 and p.actor_id = $2`, wsID, viewerID)
	if err != nil {
		return wrap(err, "snapshot: viewer participation")
	}
	ids, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return wrap(err, "snapshot: viewer participation")
	}
	for _, id := range ids {
		participating[id] = true
	}
	visible := map[string]bool{}
	snap.Threads = []domain.Thread{}
	for i := range threads {
		if domain.CanSeeThread(&threads[i], viewer, participating[threads[i].ID]) {
			visible[threads[i].ID] = true
			snap.Threads = append(snap.Threads, threads[i])
		}
	}

	step("thread participants", func() (e error) {
		all, e := list(ctx, tx, func(r scanner) (*domain.ThreadParticipant, error) {
			var p domain.ThreadParticipant
			return &p, r.Scan(&p.ThreadID, &p.ActorID, &p.ActorKind, &p.Role, &p.CreatedAt)
		}, `select p.thread_id, p.actor_id, p.actor_kind, p.role, p.created_at from thread_participants p
			join threads th on th.id = p.thread_id where th.workspace_id = $1 order by p.thread_id, p.actor_id`, wsID)
		snap.ThreadParticipants = filterVisible(all, visible, func(p domain.ThreadParticipant) string { return p.ThreadID })
		return
	})
	step("thread contexts", func() (e error) {
		all, e := list(ctx, tx, func(r scanner) (*domain.ThreadContext, error) {
			var c domain.ThreadContext
			return &c, r.Scan(&c.ThreadID, &c.Kind, &c.Value, &c.CreatedAt)
		}, `select c.thread_id, c.kind, c.value, c.created_at from thread_contexts c
			join threads th on th.id = c.thread_id where th.workspace_id = $1 order by c.thread_id, c.value`, wsID)
		snap.ThreadContexts = filterVisible(all, visible, func(c domain.ThreadContext) string { return c.ThreadID })
		return
	})
	step("chat configs", func() (e error) {
		all, e := list(ctx, tx, func(r scanner) (*domain.ChatConfig, error) {
			var c domain.ChatConfig
			return &c, r.Scan(&c.ThreadID, &c.AgentID, &c.Model, &c.Branch, &c.UpdatedAt)
		}, `select c.thread_id, c.agent_id, c.model, c.branch, c.updated_at from chat_configs c
			join threads th on th.id = c.thread_id where th.workspace_id = $1 order by c.thread_id`, wsID)
		snap.ChatConfigs = filterVisible(all, visible, func(c domain.ChatConfig) string { return c.ThreadID })
		return
	})
	step("messages", func() (e error) {
		all, e := list(ctx, tx, scanMessage, `select `+prefixed("m", messageCols)+` from messages m
			join threads th on th.id = m.thread_id where th.workspace_id = $1 order by m.created_at, m.id`, wsID)
		snap.Messages = filterVisible(all, visible, func(m domain.Message) string { return m.ThreadID })
		return
	})
	step("thread reads", func() (e error) {
		// Read marks are per user; a client only ever needs its own.
		all, e := list(ctx, tx, func(r scanner) (*domain.ThreadRead, error) {
			var tr domain.ThreadRead
			return &tr, r.Scan(&tr.ThreadID, &tr.UserID, &tr.LastReadAt)
		}, `select r.thread_id, r.user_id, r.last_read_at from thread_reads r
			join threads th on th.id = r.thread_id where th.workspace_id = $1 and r.user_id = $2 order by r.thread_id`, wsID, viewerID)
		snap.ThreadReads = filterVisible(all, visible, func(tr domain.ThreadRead) string { return tr.ThreadID })
		return
	})
	step("events", func() (e error) {
		snap.Events, e = list(ctx, tx, func(r scanner) (*domain.Event, error) {
			var ev domain.Event
			return &ev, r.Scan(&ev.ID, &ev.WorkspaceID, &ev.ActorID, &ev.ActorKind, &ev.Verb, &ev.Text, &ev.TaskID,
				&ev.FilePath, &ev.Payload, &ev.CreatedAt)
		}, `select id, workspace_id, actor_id, actor_kind, verb, text, task_id, file_path, payload, created_at
			from events where workspace_id = $1 order by created_at desc, id`, wsID)
		return
	})
	step("review decisions", func() (e error) {
		snap.ReviewDecisions, e = list(ctx, tx, func(r scanner) (*domain.ReviewDecision, error) {
			var d domain.ReviewDecision
			return &d, r.Scan(&d.ID, &d.WorkspaceID, &d.FilePath, &d.CommitSha, &d.Decision, &d.ActorID, &d.Note, &d.CreatedAt)
		}, `select id, workspace_id, file_path, commit_sha, decision, actor_id, note, created_at
			from review_decisions where workspace_id = $1 order by id`, wsID)
		return
	})
	return err
}

func filterVisible[T any](items []T, visible map[string]bool, threadID func(T) string) []T {
	out := []T{}
	for _, it := range items {
		if visible[threadID(it)] {
			out = append(out, it)
		}
	}
	return out
}

func (s *Store) requireWorkspace(ctx context.Context, op, workspaceID string) error {
	var ok bool
	if err := s.pool.QueryRow(ctx, `select exists (select 1 from workspaces where id = $1)`, workspaceID).Scan(&ok); err != nil {
		return wrap(err, "%s: workspace %q", op, workspaceID)
	}
	if !ok {
		return fmt.Errorf("%s: workspace %q: %w", op, workspaceID, store.ErrNotFound)
	}
	return nil
}

func (s *Store) ListOps(ctx context.Context, workspaceID string, since int64, limit int) ([]domain.Op, bool, error) {
	if err := s.requireWorkspace(ctx, "list ops", workspaceID); err != nil {
		return nil, false, err
	}
	if limit <= 0 {
		limit = 500
	}
	ops, err := list(ctx, s.pool, func(r scanner) (*domain.Op, error) {
		var op domain.Op
		var payload []byte
		err := r.Scan(&op.Seq, &op.ID, &op.Op, &op.EntityType, &op.EntityID, &payload, &op.ActorID, &op.ActorKind, &op.ClientID, &op.At)
		op.Payload = payload
		return &op, err
	}, `select seq, coalesce(idempotency_key, ''), op, entity_type, entity_id, payload, actor_id, actor_kind, client_id, created_at
		from oplog where workspace_id = $1 and seq > $2 order by seq limit $3`, workspaceID, since, limit+1)
	if err != nil {
		return nil, false, wrap(err, "list ops %q", workspaceID)
	}
	hasMore := len(ops) > limit
	if hasMore {
		ops = ops[:limit]
	}
	return ops, hasMore, nil
}

func (s *Store) HeadSeq(ctx context.Context, workspaceID string) (int64, error) {
	if err := s.requireWorkspace(ctx, "head seq", workspaceID); err != nil {
		return 0, err
	}
	var seq int64
	err := s.pool.QueryRow(ctx, `select coalesce(max(seq), 0) from oplog where workspace_id = $1`, workspaceID).Scan(&seq)
	return seq, wrap(err, "head seq %q", workspaceID)
}

// OldestSeq is 0 because the oplog is not trimmed yet, so every gap is replayable. It must
// not be derived from min(seq): the bigserial is shared by all workspaces, so a
// workspace's first op rarely has seq 1, and that would force needless resyncs.
func (s *Store) OldestSeq(ctx context.Context, workspaceID string) (int64, error) {
	if err := s.requireWorkspace(ctx, "oldest seq", workspaceID); err != nil {
		return 0, err
	}
	return 0, nil
}
