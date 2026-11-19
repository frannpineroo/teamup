package pgstore

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/store"
)

// Apply runs fn inside one transaction. The workspace row is locked FOR UPDATE first, so
// every batch for a workspace is serialised: oplog seqs and task seqs are handed out in
// commit order and a snapshot never observes a gap that a later commit fills in.
func (s *Store) Apply(ctx context.Context, workspaceID string, fn func(context.Context, store.Tx) error) error {
	return pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		var orgID string
		err := tx.QueryRow(ctx, `select org_id from workspaces where id = $1 for update`, workspaceID).Scan(&orgID)
		if err != nil {
			return wrap(err, "apply: workspace %q", workspaceID)
		}
		return fn(ctx, &pgTx{tx: tx, workspaceID: workspaceID, orgID: orgID})
	})
}

// pgTx implements store.Tx. Every read and write is scoped to its workspace, the same way
// the memstore scopes them to one bucket.
type pgTx struct {
	tx          pgx.Tx
	workspaceID string
	orgID       string

	taskSeq       int
	taskSeqLoaded bool

	prNumber       int
	prNumberLoaded bool
}

var _ store.Tx = (*pgTx)(nil)

// --- oplog and events ------------------------------------------------------------

func (t *pgTx) OpByID(ctx context.Context, opID string) (*domain.Op, error) {
	var op domain.Op
	var payload []byte
	err := t.tx.QueryRow(ctx, `select seq, idempotency_key, op, entity_type, entity_id, payload,
			actor_id, actor_kind, client_id, created_at
		from oplog where workspace_id = $1 and idempotency_key = $2`, t.workspaceID, opID,
	).Scan(&op.Seq, &op.ID, &op.Op, &op.EntityType, &op.EntityID, &payload, &op.ActorID, &op.ActorKind, &op.ClientID, &op.At)
	if err != nil {
		return nil, wrap(err, "op %q", opID)
	}
	op.Payload = payload
	return &op, nil
}

func (t *pgTx) AppendOp(ctx context.Context, op *domain.Op) (int64, error) {
	payload := string(op.Payload)
	if payload == "" {
		payload = "{}"
	}
	at := op.At
	if at.IsZero() {
		at = time.Now().UTC()
	}
	// A replayed id is reported as ErrConflict without failing the statement, which would
	// abort the whole batch in Postgres.
	err := t.tx.QueryRow(ctx, `insert into oplog (workspace_id, entity_type, entity_id, op, payload,
			actor_id, actor_kind, client_id, idempotency_key, created_at)
		values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
		on conflict (workspace_id, idempotency_key) do nothing
		returning seq`,
		t.workspaceID, op.EntityType, op.EntityID, op.Op, payload, op.ActorID, op.ActorKind, op.ClientID, op.ID, at,
	).Scan(&op.Seq)
	if err == pgx.ErrNoRows {
		return 0, fmt.Errorf("append op %q: %w", op.ID, store.ErrConflict)
	}
	if err != nil {
		return 0, wrap(err, "append op %q", op.ID)
	}
	return op.Seq, nil
}

func (t *pgTx) AppendEvent(ctx context.Context, e *domain.Event) error {
	payload := e.Payload
	if payload == nil {
		payload = map[string]any{}
	}
	_, err := t.write(ctx, `insert into events (id, workspace_id, actor_id, actor_kind, verb, text,
			task_id, file_path, payload, created_at)
		values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
		e.ID, t.workspaceID, e.ActorID, e.ActorKind, e.Verb, e.Text, e.TaskID, e.FilePath, payload, e.CreatedAt)
	return wrap(err, "append event %q", e.ID)
}

// --- authorization context -------------------------------------------------------

func (t *pgTx) Workspace(ctx context.Context) (*domain.Workspace, error) {
	w, err := scanWorkspace(t.tx.QueryRow(ctx, `select `+workspaceCols+` from workspaces where id = $1`, t.workspaceID))
	if err != nil {
		return nil, wrap(err, "workspace %q", t.workspaceID)
	}
	return w, nil
}

func (t *pgTx) Org(ctx context.Context) (*domain.Organization, error) {
	o, err := scanOrg(t.tx.QueryRow(ctx, `select `+orgCols+` from organizations where id = $1`, t.orgID))
	if err != nil {
		return nil, wrap(err, "org %q", t.orgID)
	}
	return o, nil
}

func (t *pgTx) OrgRole(ctx context.Context, userID string) (domain.OrgRole, bool, error) {
	return t.role(ctx, `select role from org_memberships where org_id = $1 and user_id = $2`, t.orgID, userID)
}

func (t *pgTx) WorkspaceRole(ctx context.Context, userID string) (domain.OrgRole, bool, error) {
	return t.role(ctx, `select role from workspace_memberships where workspace_id = $1 and user_id = $2`, t.workspaceID, userID)
}

func (t *pgTx) role(ctx context.Context, sql, scopeID, userID string) (domain.OrgRole, bool, error) {
	var role domain.OrgRole
	err := t.tx.QueryRow(ctx, sql, scopeID, userID).Scan(&role)
	if err == pgx.ErrNoRows {
		return "", false, nil
	}
	if err != nil {
		return "", false, wrap(err, "role for %q", userID)
	}
	return role, true, nil
}

func (t *pgTx) ActorExists(ctx context.Context, actorID string, kind domain.ActorKind) (bool, error) {
	var sql string
	switch kind {
	case domain.ActorUser:
		sql = `select exists (select 1 from org_memberships where org_id = $1 and user_id = $2)`
	case domain.ActorAgent:
		sql = `select exists (select 1 from agents where org_id = $1 and id = $2)`
	default:
		return false, nil
	}
	var ok bool
	if err := t.tx.QueryRow(ctx, sql, t.orgID, actorID).Scan(&ok); err != nil {
		return false, wrap(err, "actor exists %q", actorID)
	}
	return ok, nil
}

func (t *pgTx) ActorName(ctx context.Context, actorID string, kind domain.ActorKind) (string, error) {
	switch kind {
	case domain.ActorUser:
		var name string
		err := t.tx.QueryRow(ctx, `select name from users where id = $1`, actorID).Scan(&name)
		if err == nil {
			return name, nil
		}
		if err != pgx.ErrNoRows {
			return "", wrap(err, "actor name %q", actorID)
		}
	case domain.ActorAgent:
		var name string
		var label *string
		err := t.tx.QueryRow(ctx, `select name, label from agents where id = $1`, actorID).Scan(&name, &label)
		if err == nil {
			if label != nil && *label != "" {
				return name + " — " + *label, nil
			}
			return name, nil
		}
		if err != pgx.ErrNoRows {
			return "", wrap(err, "actor name %q", actorID)
		}
	}
	return actorID, nil
}

// exec runs a write and reports ErrNotFound when a workspace-scoped upsert matched a row
// that belongs to another workspace.
func (t *pgTx) exec(ctx context.Context, format, id string, sql string, args ...any) error {
	tag, err := t.write(ctx, sql, args...)
	if err != nil {
		return wrap(err, format, id)
	}
	if tag.RowsAffected() == 0 {
		return fmt.Errorf("%s: belongs to another workspace: %w", fmt.Sprintf(format, id), store.ErrConflict)
	}
	return nil
}

// --- tasks -------------------------------------------------------------------------

// taskCols reads the due date as YYYY-MM-DD text, so DueDate is a plain *string in Go.
const taskCols = `id, workspace_id, seq, title, description, status, progress, branch, priority,
	to_char(due_date, 'YYYY-MM-DD'), created_by, created_at, updated_at`

func scanTask(r scanner) (*domain.Task, error) {
	var tk domain.Task
	err := r.Scan(&tk.ID, &tk.WorkspaceID, &tk.Seq, &tk.Title, &tk.Description, &tk.Status, &tk.Progress,
		&tk.Branch, &tk.Priority, &tk.DueDate, &tk.CreatedBy, &tk.CreatedAt, &tk.UpdatedAt)
	return &tk, err
}

func (t *pgTx) GetTask(ctx context.Context, id string) (*domain.Task, error) {
	tk, err := scanTask(t.tx.QueryRow(ctx, `select `+taskCols+` from tasks where id = $1 and workspace_id = $2`, id, t.workspaceID))
	if err != nil {
		return nil, wrap(err, "task %q", id)
	}
	return tk, nil
}

func (t *pgTx) TaskIDsByBranch(ctx context.Context, branch string) ([]string, error) {
	rows, err := t.tx.Query(ctx, `select id from tasks where workspace_id = $1 and branch = $2`, t.workspaceID, branch)
	if err != nil {
		return nil, wrap(err, "tasks by branch %q", branch)
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

func (t *pgTx) PutTask(ctx context.Context, tk *domain.Task) error {
	tk.WorkspaceID = t.workspaceID
	priority := tk.Priority
	if priority == "" {
		priority = domain.PriorityNone
	}
	err := t.exec(ctx, "put task %q", tk.ID, `insert into tasks (id, workspace_id, seq, title, description,
			status, progress, branch, priority, due_date, created_by, created_at, updated_at)
		values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::text::date, $11, $12, $13)
		on conflict (id) do update set seq = excluded.seq, title = excluded.title,
			description = excluded.description, status = excluded.status, progress = excluded.progress,
			branch = excluded.branch, priority = excluded.priority, due_date = excluded.due_date,
			updated_at = excluded.updated_at
		where tasks.workspace_id = excluded.workspace_id`,
		tk.ID, tk.WorkspaceID, tk.Seq, tk.Title, tk.Description, tk.Status, tk.Progress, tk.Branch,
		priority, tk.DueDate, tk.CreatedBy, tk.CreatedAt, tk.UpdatedAt)
	if err != nil {
		return err
	}
	if t.taskSeqLoaded && tk.Seq > t.taskSeq {
		t.taskSeq = tk.Seq
	}
	return nil
}

func (t *pgTx) NextTaskSeq(ctx context.Context) (int, error) {
	if !t.taskSeqLoaded {
		if err := t.tx.QueryRow(ctx, `select coalesce(max(seq), 0) from tasks where workspace_id = $1`, t.workspaceID).Scan(&t.taskSeq); err != nil {
			return 0, wrap(err, "next task seq")
		}
		t.taskSeqLoaded = true
	}
	t.taskSeq++
	return t.taskSeq, nil
}

// inWorkspaceTask restricts a satellite row to tasks of this workspace.
const inWorkspaceTask = `task_id in (select id from tasks where workspace_id = $%d)`

func (t *pgTx) GetTaskAssignee(ctx context.Context, taskID, actorID string) (*domain.TaskAssignee, error) {
	var a domain.TaskAssignee
	err := t.tx.QueryRow(ctx, `select task_id, actor_id, actor_kind, created_at from task_assignees
		where task_id = $1 and actor_id = $2 and `+fmt.Sprintf(inWorkspaceTask, 3), taskID, actorID, t.workspaceID,
	).Scan(&a.TaskID, &a.ActorID, &a.ActorKind, &a.CreatedAt)
	if err != nil {
		return nil, wrap(err, "assignee %s/%s", taskID, actorID)
	}
	return &a, nil
}

func (t *pgTx) PutTaskAssignee(ctx context.Context, a *domain.TaskAssignee) error {
	if err := t.requireTask(ctx, a.TaskID); err != nil {
		return err
	}
	_, err := t.write(ctx, `insert into task_assignees (task_id, actor_id, actor_kind, created_at)
		values ($1, $2, $3, $4) on conflict (task_id, actor_id) do update set actor_kind = excluded.actor_kind`,
		a.TaskID, a.ActorID, a.ActorKind, a.CreatedAt)
	return wrap(err, "put assignee %s/%s", a.TaskID, a.ActorID)
}

func (t *pgTx) DeleteTaskAssignee(ctx context.Context, taskID, actorID string) error {
	_, err := t.write(ctx, `delete from task_assignees where task_id = $1 and actor_id = $2 and `+
		fmt.Sprintf(inWorkspaceTask, 3), taskID, actorID, t.workspaceID)
	return wrap(err, "delete assignee %s/%s", taskID, actorID)
}

func (t *pgTx) GetTaskFile(ctx context.Context, taskID, filePath string) (*domain.TaskFile, error) {
	var f domain.TaskFile
	err := t.tx.QueryRow(ctx, `select task_id, file_path, created_at from task_files
		where task_id = $1 and file_path = $2 and `+fmt.Sprintf(inWorkspaceTask, 3), taskID, filePath, t.workspaceID,
	).Scan(&f.TaskID, &f.FilePath, &f.CreatedAt)
	if err != nil {
		return nil, wrap(err, "task file %s/%s", taskID, filePath)
	}
	return &f, nil
}

func (t *pgTx) PutTaskFile(ctx context.Context, f *domain.TaskFile) error {
	if err := t.requireTask(ctx, f.TaskID); err != nil {
		return err
	}
	_, err := t.write(ctx, `insert into task_files (task_id, file_path, created_at) values ($1, $2, $3)
		on conflict (task_id, file_path) do nothing`, f.TaskID, f.FilePath, f.CreatedAt)
	return wrap(err, "put task file %s/%s", f.TaskID, f.FilePath)
}

func (t *pgTx) DeleteTaskFile(ctx context.Context, taskID, filePath string) error {
	_, err := t.write(ctx, `delete from task_files where task_id = $1 and file_path = $2 and `+
		fmt.Sprintf(inWorkspaceTask, 3), taskID, filePath, t.workspaceID)
	return wrap(err, "delete task file %s/%s", taskID, filePath)
}

// --- labels ---------------------------------------------------------------------------

const labelCols = `id, workspace_id, name, color, created_by, created_at`

func scanLabel(r scanner) (*domain.Label, error) {
	var l domain.Label
	err := r.Scan(&l.ID, &l.WorkspaceID, &l.Name, &l.Color, &l.CreatedBy, &l.CreatedAt)
	return &l, err
}

func (t *pgTx) GetLabel(ctx context.Context, id string) (*domain.Label, error) {
	l, err := scanLabel(t.tx.QueryRow(ctx, `select `+labelCols+` from labels where id = $1 and workspace_id = $2`, id, t.workspaceID))
	if err != nil {
		return nil, wrap(err, "label %q", id)
	}
	return l, nil
}

func (t *pgTx) LabelByName(ctx context.Context, name string) (*domain.Label, error) {
	l, err := scanLabel(t.tx.QueryRow(ctx, `select `+labelCols+` from labels
		where workspace_id = $1 and lower(name) = lower($2)`, t.workspaceID, name))
	if err != nil {
		return nil, wrap(err, "label named %q", name)
	}
	return l, nil
}

func (t *pgTx) CountLabels(ctx context.Context) (int, error) {
	var n int
	err := t.tx.QueryRow(ctx, `select count(*) from labels where workspace_id = $1`, t.workspaceID).Scan(&n)
	return n, wrap(err, "count labels")
}

func (t *pgTx) PutLabel(ctx context.Context, l *domain.Label) error {
	return t.exec(ctx, "put label %q", l.ID, `insert into labels (`+labelCols+`) values ($1, $2, $3, $4, $5, $6)
		on conflict (id) do update set name = excluded.name, color = excluded.color
		where labels.workspace_id = excluded.workspace_id`,
		l.ID, t.workspaceID, l.Name, l.Color, l.CreatedBy, l.CreatedAt)
}

func (t *pgTx) DeleteLabel(ctx context.Context, id string) error {
	_, err := t.write(ctx, `delete from labels where id = $1 and workspace_id = $2`, id, t.workspaceID)
	return wrap(err, "delete label %q", id)
}

func (t *pgTx) GetTaskLabel(ctx context.Context, taskID, labelID string) (*domain.TaskLabel, error) {
	var tl domain.TaskLabel
	err := t.tx.QueryRow(ctx, `select task_id, label_id, created_at from task_labels
		where task_id = $1 and label_id = $2 and `+fmt.Sprintf(inWorkspaceTask, 3), taskID, labelID, t.workspaceID,
	).Scan(&tl.TaskID, &tl.LabelID, &tl.CreatedAt)
	if err != nil {
		return nil, wrap(err, "task label %s/%s", taskID, labelID)
	}
	return &tl, nil
}

func (t *pgTx) PutTaskLabel(ctx context.Context, tl *domain.TaskLabel) error {
	if err := t.requireTask(ctx, tl.TaskID); err != nil {
		return err
	}
	// A task may only carry a label of its own workspace.
	if _, err := t.GetLabel(ctx, tl.LabelID); err != nil {
		return err
	}
	_, err := t.write(ctx, `insert into task_labels (task_id, label_id, created_at) values ($1, $2, $3)
		on conflict (task_id, label_id) do nothing`, tl.TaskID, tl.LabelID, tl.CreatedAt)
	return wrap(err, "put task label %s/%s", tl.TaskID, tl.LabelID)
}

func (t *pgTx) DeleteTaskLabel(ctx context.Context, taskID, labelID string) error {
	_, err := t.write(ctx, `delete from task_labels where task_id = $1 and label_id = $2 and `+
		fmt.Sprintf(inWorkspaceTask, 3), taskID, labelID, t.workspaceID)
	return wrap(err, "delete task label %s/%s", taskID, labelID)
}

// requireTask rejects satellite writes aimed at another workspace's task.
func (t *pgTx) requireTask(ctx context.Context, taskID string) error {
	var ok bool
	if err := t.tx.QueryRow(ctx, `select exists (select 1 from tasks where id = $1 and workspace_id = $2)`,
		taskID, t.workspaceID).Scan(&ok); err != nil {
		return wrap(err, "task %q", taskID)
	}
	if !ok {
		return fmt.Errorf("task %q: %w", taskID, store.ErrNotFound)
	}
	return nil
}

// --- checklist ----------------------------------------------------------------------

func (t *pgTx) GetChecklistItem(ctx context.Context, id string) (*domain.ChecklistItem, error) {
	var c domain.ChecklistItem
	err := t.tx.QueryRow(ctx, `select id, task_id, text, done, position, created_at, updated_at
		from task_checklist_items where id = $1 and `+fmt.Sprintf(inWorkspaceTask, 2), id, t.workspaceID,
	).Scan(&c.ID, &c.TaskID, &c.Text, &c.Done, &c.Position, &c.CreatedAt, &c.UpdatedAt)
	if err != nil {
		return nil, wrap(err, "checklist item %q", id)
	}
	return &c, nil
}

func (t *pgTx) PutChecklistItem(ctx context.Context, c *domain.ChecklistItem) error {
	if err := t.requireTask(ctx, c.TaskID); err != nil {
		return err
	}
	return t.exec(ctx, "put checklist item %q", c.ID, `insert into task_checklist_items
			(id, task_id, text, done, position, created_at, updated_at)
		values ($1, $2, $3, $4, $5, $6, $7)
		on conflict (id) do update set text = excluded.text, done = excluded.done,
			position = excluded.position, updated_at = excluded.updated_at
		where task_checklist_items.task_id = excluded.task_id`,
		c.ID, c.TaskID, c.Text, c.Done, c.Position, c.CreatedAt, c.UpdatedAt)
}

func (t *pgTx) DeleteChecklistItem(ctx context.Context, id string) error {
	_, err := t.write(ctx, `delete from task_checklist_items where id = $1 and `+
		fmt.Sprintf(inWorkspaceTask, 2), id, t.workspaceID)
	return wrap(err, "delete checklist item %q", id)
}

func (t *pgTx) CountChecklistItems(ctx context.Context, taskID string) (int, error) {
	var n int
	err := t.tx.QueryRow(ctx, `select count(*) from task_checklist_items where task_id = $1 and `+
		fmt.Sprintf(inWorkspaceTask, 2), taskID, t.workspaceID).Scan(&n)
	return n, wrap(err, "count checklist items %q", taskID)
}

// --- threads --------------------------------------------------------------------------

const threadCols = `id, workspace_id, kind, subject_id, title, visibility, created_by, created_at, updated_at`

func scanThread(r scanner) (*domain.Thread, error) {
	var th domain.Thread
	err := r.Scan(&th.ID, &th.WorkspaceID, &th.Kind, &th.SubjectID, &th.Title, &th.Visibility, &th.CreatedBy,
		&th.CreatedAt, &th.UpdatedAt)
	return &th, err
}

const inWorkspaceThread = `thread_id in (select id from threads where workspace_id = $%d)`

func (t *pgTx) GetThread(ctx context.Context, id string) (*domain.Thread, error) {
	th, err := scanThread(t.tx.QueryRow(ctx, `select `+threadCols+` from threads where id = $1 and workspace_id = $2`, id, t.workspaceID))
	if err != nil {
		return nil, wrap(err, "thread %q", id)
	}
	return th, nil
}

func (t *pgTx) GetThreadBySubject(ctx context.Context, kind domain.ThreadKind, subjectID *string) (*domain.Thread, error) {
	th, err := scanThread(t.tx.QueryRow(ctx, `select `+threadCols+` from threads
		where workspace_id = $1 and kind = $2 and subject_id is not distinct from $3
		order by created_at, id limit 1`, t.workspaceID, kind, subjectID))
	if err != nil {
		return nil, wrap(err, "thread %s/%v", kind, domain.Deref(subjectID))
	}
	return th, nil
}

func (t *pgTx) PutThread(ctx context.Context, th *domain.Thread) error {
	th.WorkspaceID = t.workspaceID
	return t.exec(ctx, "put thread %q", th.ID, `insert into threads (`+threadCols+`)
		values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
		on conflict (id) do update set title = excluded.title, visibility = excluded.visibility,
			updated_at = excluded.updated_at
		where threads.workspace_id = excluded.workspace_id`,
		th.ID, th.WorkspaceID, th.Kind, th.SubjectID, th.Title, th.Visibility, th.CreatedBy, th.CreatedAt, th.UpdatedAt)
}

func (t *pgTx) requireThread(ctx context.Context, threadID string) error {
	var ok bool
	if err := t.tx.QueryRow(ctx, `select exists (select 1 from threads where id = $1 and workspace_id = $2)`,
		threadID, t.workspaceID).Scan(&ok); err != nil {
		return wrap(err, "thread %q", threadID)
	}
	if !ok {
		return fmt.Errorf("thread %q: %w", threadID, store.ErrNotFound)
	}
	return nil
}

func (t *pgTx) GetThreadParticipant(ctx context.Context, threadID, actorID string) (*domain.ThreadParticipant, error) {
	var p domain.ThreadParticipant
	err := t.tx.QueryRow(ctx, `select thread_id, actor_id, actor_kind, role, created_at from thread_participants
		where thread_id = $1 and actor_id = $2 and `+fmt.Sprintf(inWorkspaceThread, 3), threadID, actorID, t.workspaceID,
	).Scan(&p.ThreadID, &p.ActorID, &p.ActorKind, &p.Role, &p.CreatedAt)
	if err != nil {
		return nil, wrap(err, "participant %s/%s", threadID, actorID)
	}
	return &p, nil
}

func (t *pgTx) PutThreadParticipant(ctx context.Context, p *domain.ThreadParticipant) error {
	if err := t.requireThread(ctx, p.ThreadID); err != nil {
		return err
	}
	_, err := t.write(ctx, `insert into thread_participants (thread_id, actor_id, actor_kind, role, created_at)
		values ($1, $2, $3, $4, $5)
		on conflict (thread_id, actor_id) do update set actor_kind = excluded.actor_kind, role = excluded.role`,
		p.ThreadID, p.ActorID, p.ActorKind, p.Role, p.CreatedAt)
	return wrap(err, "put participant %s/%s", p.ThreadID, p.ActorID)
}

func (t *pgTx) DeleteThreadParticipant(ctx context.Context, threadID, actorID string) error {
	_, err := t.write(ctx, `delete from thread_participants where thread_id = $1 and actor_id = $2 and `+
		fmt.Sprintf(inWorkspaceThread, 3), threadID, actorID, t.workspaceID)
	return wrap(err, "delete participant %s/%s", threadID, actorID)
}

func (t *pgTx) PutThreadContext(ctx context.Context, c *domain.ThreadContext) error {
	if err := t.requireThread(ctx, c.ThreadID); err != nil {
		return err
	}
	_, err := t.write(ctx, `insert into thread_contexts (thread_id, kind, value, created_at) values ($1, $2, $3, $4)
		on conflict (thread_id, kind, value) do nothing`, c.ThreadID, c.Kind, c.Value, c.CreatedAt)
	return wrap(err, "put thread context %s/%s", c.ThreadID, c.Value)
}

func (t *pgTx) DeleteThreadContext(ctx context.Context, threadID string, kind domain.ContextKind, value string) error {
	_, err := t.write(ctx, `delete from thread_contexts where thread_id = $1 and kind = $2 and value = $3 and `+
		fmt.Sprintf(inWorkspaceThread, 4), threadID, kind, value, t.workspaceID)
	return wrap(err, "delete thread context %s/%s", threadID, value)
}

func (t *pgTx) GetChatConfig(ctx context.Context, threadID string) (*domain.ChatConfig, error) {
	var c domain.ChatConfig
	err := t.tx.QueryRow(ctx, `select thread_id, agent_id, model, branch, updated_at from chat_configs
		where thread_id = $1 and `+fmt.Sprintf(inWorkspaceThread, 2), threadID, t.workspaceID,
	).Scan(&c.ThreadID, &c.AgentID, &c.Model, &c.Branch, &c.UpdatedAt)
	if err != nil {
		return nil, wrap(err, "chat config %q", threadID)
	}
	return &c, nil
}

func (t *pgTx) PutChatConfig(ctx context.Context, c *domain.ChatConfig) error {
	if err := t.requireThread(ctx, c.ThreadID); err != nil {
		return err
	}
	_, err := t.write(ctx, `insert into chat_configs (thread_id, agent_id, model, branch, updated_at)
		values ($1, $2, $3, $4, $5)
		on conflict (thread_id) do update set agent_id = excluded.agent_id, model = excluded.model,
			branch = excluded.branch, updated_at = excluded.updated_at`,
		c.ThreadID, c.AgentID, c.Model, c.Branch, c.UpdatedAt)
	return wrap(err, "put chat config %q", c.ThreadID)
}

func (t *pgTx) PutThreadRead(ctx context.Context, r *domain.ThreadRead) error {
	if err := t.requireThread(ctx, r.ThreadID); err != nil {
		return err
	}
	_, err := t.write(ctx, `insert into thread_reads (thread_id, user_id, last_read_at) values ($1, $2, $3)
		on conflict (thread_id, user_id) do update set last_read_at = excluded.last_read_at`,
		r.ThreadID, r.UserID, r.LastReadAt)
	return wrap(err, "put thread read %s/%s", r.ThreadID, r.UserID)
}

// --- messages ----------------------------------------------------------------------------

const messageCols = `id, thread_id, author_id, author_kind, body, created_at, edited_at, anchor_file, anchor_line, anchor_side, anchor_sha`

func scanMessage(r scanner) (*domain.Message, error) {
	var m domain.Message
	var file, side, sha *string
	var line *int
	err := r.Scan(&m.ID, &m.ThreadID, &m.AuthorID, &m.AuthorKind, &m.Body, &m.CreatedAt, &m.EditedAt, &file, &line, &side, &sha)
	if err == nil && file != nil && line != nil && side != nil && sha != nil {
		m.Anchor = &domain.MessageAnchor{FilePath: *file, Line: *line, Side: *side, CommitSha: *sha}
	}
	return &m, err
}

func (t *pgTx) GetMessage(ctx context.Context, id string) (*domain.Message, error) {
	m, err := scanMessage(t.tx.QueryRow(ctx, `select `+messageCols+` from messages where id = $1 and `+
		fmt.Sprintf(inWorkspaceThread, 2), id, t.workspaceID))
	if err != nil {
		return nil, wrap(err, "message %q", id)
	}
	return m, nil
}

func (t *pgTx) PutMessage(ctx context.Context, m *domain.Message) error {
	if err := t.requireThread(ctx, m.ThreadID); err != nil {
		return err
	}
	var file, side, sha *string
	var line *int
	if a := m.Anchor; a != nil {
		file, line, side, sha = &a.FilePath, &a.Line, &a.Side, &a.CommitSha
	}
	return t.exec(ctx, "put message %q", m.ID, `insert into messages (`+messageCols+`)
		values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
		on conflict (id) do update set body = excluded.body, edited_at = excluded.edited_at
		where messages.thread_id = excluded.thread_id`,
		m.ID, m.ThreadID, m.AuthorID, m.AuthorKind, m.Body, m.CreatedAt, m.EditedAt, file, line, side, sha)
}

// --- review decisions ----------------------------------------------------------------------

func (t *pgTx) PutReviewDecision(ctx context.Context, d *domain.ReviewDecision) error {
	d.WorkspaceID = t.workspaceID
	return t.exec(ctx, "put review decision %q", d.ID, `insert into review_decisions
			(id, workspace_id, pr_id, file_path, commit_sha, decision, actor_id, note, created_at)
		values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
		on conflict (id) do update set decision = excluded.decision, note = excluded.note
		where review_decisions.workspace_id = excluded.workspace_id`,
		d.ID, d.WorkspaceID, d.PrID, d.FilePath, d.CommitSha, d.Decision, d.ActorID, d.Note, d.CreatedAt)
}

// --- agent runs -----------------------------------------------------------------------------

const agentRunCols = `id, workspace_id, agent_id, cli, branch, started_by, thread_id, task_id, status, worktree_path,
	error, diffstat, last_activity_at, started_at, finished_at, created_at, updated_at`

func scanAgentRun(r scanner) (*domain.AgentRun, error) {
	var run domain.AgentRun
	var diffstat []byte
	err := r.Scan(&run.ID, &run.WorkspaceID, &run.AgentID, &run.CLI, &run.Branch, &run.StartedBy, &run.ThreadID,
		&run.TaskID, &run.Status, &run.WorktreePath, &run.Error, &diffstat, &run.LastActivityAt, &run.StartedAt,
		&run.FinishedAt, &run.CreatedAt, &run.UpdatedAt)
	if err != nil {
		return nil, err
	}
	if diffstat != nil {
		if err := json.Unmarshal(diffstat, &run.Diffstat); err != nil {
			return nil, fmt.Errorf("agent run %q diffstat: %w", run.ID, err)
		}
	}
	return &run, nil
}

func (t *pgTx) GetAgentRun(ctx context.Context, id string) (*domain.AgentRun, error) {
	r, err := scanAgentRun(t.tx.QueryRow(ctx, `select `+agentRunCols+` from agent_runs where id = $1 and workspace_id = $2`, id, t.workspaceID))
	if err != nil {
		return nil, wrap(err, "agent run %q", id)
	}
	return r, nil
}

func (t *pgTx) PutAgentRun(ctx context.Context, r *domain.AgentRun) error {
	r.WorkspaceID = t.workspaceID
	var diffstat []byte // nil is SQL null
	if r.Diffstat != nil {
		var err error
		if diffstat, err = json.Marshal(r.Diffstat); err != nil {
			return err
		}
	}
	return t.exec(ctx, "put agent run %q", r.ID, `insert into agent_runs (`+agentRunCols+`)
		values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
		on conflict (id) do update set agent_id = excluded.agent_id, cli = excluded.cli,
			started_by = excluded.started_by, status = excluded.status, worktree_path = excluded.worktree_path,
			error = excluded.error, diffstat = excluded.diffstat, last_activity_at = excluded.last_activity_at,
			branch = excluded.branch, started_at = excluded.started_at, finished_at = excluded.finished_at,
			updated_at = excluded.updated_at
		where agent_runs.workspace_id = excluded.workspace_id`,
		r.ID, r.WorkspaceID, r.AgentID, r.CLI, r.Branch, r.StartedBy, r.ThreadID, r.TaskID, r.Status, r.WorktreePath,
		r.Error, diffstat, r.LastActivityAt, r.StartedAt, r.FinishedAt, r.CreatedAt, r.UpdatedAt)
}

// --- pull requests -------------------------------------------------------------------------

const prCols = `id, workspace_id, number, title, state, author_id, task_id, branch, base, head_sha, created_at, updated_at`

func scanPullRequest(r scanner) (*domain.PullRequest, error) {
	var pr domain.PullRequest
	err := r.Scan(&pr.ID, &pr.WorkspaceID, &pr.Number, &pr.Title, &pr.State, &pr.AuthorID, &pr.TaskID,
		&pr.Branch, &pr.Base, &pr.HeadSha, &pr.CreatedAt, &pr.UpdatedAt)
	return &pr, err
}

func (t *pgTx) GetPullRequest(ctx context.Context, id string) (*domain.PullRequest, error) {
	pr, err := scanPullRequest(t.tx.QueryRow(ctx, `select `+prCols+` from pull_requests where id = $1 and workspace_id = $2`, id, t.workspaceID))
	if err != nil {
		return nil, wrap(err, "pull request %q", id)
	}
	return pr, nil
}

func (t *pgTx) PullRequestsByTask(ctx context.Context, taskID string) ([]domain.PullRequest, error) {
	return t.listPullRequests(ctx, `where workspace_id = $1 and task_id = $2 order by number desc`, taskID)
}

func (t *pgTx) OpenPullRequestsByBranch(ctx context.Context, branch string) ([]domain.PullRequest, error) {
	return t.listPullRequests(ctx, `where workspace_id = $1 and branch = $2 and state in ('open', 'draft') order by number`, branch)
}

func (t *pgTx) listPullRequests(ctx context.Context, where, arg string) ([]domain.PullRequest, error) {
	out, err := list(ctx, t.tx, scanPullRequest, `select `+prCols+` from pull_requests `+where, t.workspaceID, arg)
	return out, wrap(err, "list pull requests")
}

func (t *pgTx) NextPullRequestNumber(ctx context.Context) (int, error) {
	if !t.prNumberLoaded {
		if err := t.tx.QueryRow(ctx, `select coalesce(max(number), 0) from pull_requests where workspace_id = $1`, t.workspaceID).Scan(&t.prNumber); err != nil {
			return 0, wrap(err, "next pull request number")
		}
		t.prNumberLoaded = true
	}
	t.prNumber++
	return t.prNumber, nil
}

func (t *pgTx) PutPullRequest(ctx context.Context, pr *domain.PullRequest) error {
	pr.WorkspaceID = t.workspaceID
	return t.exec(ctx, "put pull request %q", pr.ID, `insert into pull_requests (`+prCols+`)
		values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
		on conflict (id) do update set number = excluded.number, title = excluded.title, state = excluded.state,
			author_id = excluded.author_id, task_id = excluded.task_id, branch = excluded.branch, base = excluded.base,
			head_sha = excluded.head_sha, updated_at = excluded.updated_at
		where pull_requests.workspace_id = excluded.workspace_id`,
		pr.ID, pr.WorkspaceID, pr.Number, pr.Title, pr.State, pr.AuthorID, pr.TaskID, pr.Branch, pr.Base, pr.HeadSha, pr.CreatedAt, pr.UpdatedAt)
}

// --- derived summaries -------------------------------------------------------------------------

func (t *pgTx) PutTaskChange(ctx context.Context, c *domain.TaskChange) error {
	if err := t.requireTask(ctx, c.TaskID); err != nil {
		return err
	}
	return t.exec(ctx, "put task change %q", c.ID, `insert into task_changes (id, task_id, file_path, summary, additions, deletions)
		values ($1, $2, $3, $4, $5, $6)
		on conflict (id) do update set file_path = excluded.file_path, summary = excluded.summary,
			additions = excluded.additions, deletions = excluded.deletions
		where task_changes.task_id = excluded.task_id`,
		c.ID, c.TaskID, c.FilePath, c.Summary, c.Additions, c.Deletions)
}

func (t *pgTx) PutTaskTest(ctx context.Context, tt *domain.TaskTest) error {
	if err := t.requireTask(ctx, tt.TaskID); err != nil {
		return err
	}
	return t.exec(ctx, "put task test %q", tt.ID, `insert into task_tests (id, task_id, name, status)
		values ($1, $2, $3, $4)
		on conflict (id) do update set name = excluded.name, status = excluded.status
		where task_tests.task_id = excluded.task_id`,
		tt.ID, tt.TaskID, tt.Name, tt.Status)
}

func (t *pgTx) ListThreadParticipants(ctx context.Context, threadID string) ([]domain.ThreadParticipant, error) {
	rows, err := t.tx.Query(ctx, `select p.thread_id, p.actor_id, p.actor_kind, p.role, p.created_at
		from thread_participants p join threads th on th.id = p.thread_id
		where p.thread_id = $1 and th.workspace_id = $2
		order by p.created_at, p.actor_id`, threadID, t.workspaceID)
	if err != nil {
		return nil, wrap(err, "list participants %q", threadID)
	}
	out, err := collect(rows, func(r scanner) (*domain.ThreadParticipant, error) {
		var p domain.ThreadParticipant
		err := r.Scan(&p.ThreadID, &p.ActorID, &p.ActorKind, &p.Role, &p.CreatedAt)
		return &p, err
	})
	if out == nil {
		out = []domain.ThreadParticipant{}
	}
	return out, wrap(err, "list participants %q", threadID)
}

func (t *pgTx) GroupThreadsWithParticipant(ctx context.Context, actorID string) ([]string, error) {
	rows, err := t.tx.Query(ctx, `select th.id from threads th
		join thread_participants p on p.thread_id = th.id and p.actor_id = $2
		where th.workspace_id = $1 and th.kind = 'chat' and th.title is not null
		order by th.id`, t.workspaceID, actorID)
	if err != nil {
		return nil, wrap(err, "groups of %q", actorID)
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, wrap(err, "groups of %q", actorID)
		}
		out = append(out, id)
	}
	return out, wrap(rows.Err(), "groups of %q", actorID)
}

func (t *pgTx) DeleteThread(ctx context.Context, threadID string) error {
	_, err := t.write(ctx, `delete from threads where id = $1 and workspace_id = $2`, threadID, t.workspaceID)
	return wrap(err, "delete thread %q", threadID)
}

func (t *pgTx) RemoveWorkspaceMember(ctx context.Context, userID string) error {
	if _, err := t.write(ctx, `delete from workspace_memberships where workspace_id = $1 and user_id = $2`,
		t.workspaceID, userID); err != nil {
		return wrap(err, "remove member %q", userID)
	}
	_, err := t.write(ctx, `delete from org_memberships om
		using workspaces w
		where w.id = $1 and om.org_id = w.org_id and om.user_id = $2
		  and not exists (select 1 from workspace_memberships m join workspaces w2 on w2.id = m.workspace_id
		                  where w2.org_id = w.org_id and m.user_id = $2)`, t.workspaceID, userID)
	return wrap(err, "remove org member %q", userID)
}
