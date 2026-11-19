package localstore

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strings"
	"time"

	_ "modernc.org/sqlite"
)

var migrations = [][]string{
	{
		`create table device (id text primary key, name text not null, created_at text not null)`,
		`create table snapshots (workspace_id text primary key, seq integer not null, body text not null, fetched_at text not null)`,
		`create table ops (workspace_id text not null, seq integer not null, body text not null, primary key (workspace_id, seq))`,
		`create table outbox (workspace_id text not null, position integer primary key autoincrement, op_id text not null, body text not null, created_at text not null, unique (workspace_id, op_id))`,
	},
	{
		`create table me (id integer primary key check (id = 1), body text not null, fetched_at text not null)`,
	},
	{
		`create table owner (id integer primary key check (id = 1), user_id text not null)`,
	},
	{
		// shared/entities.md device_workspaces; workspaces are not stored locally, so no fk.
		`create table device_workspaces (device_id text not null, workspace_id text not null, local_path text not null, last_indexed_at text, primary key (device_id, workspace_id))`,
	},
	{
		// shared/entities.md push_cursor: newest reflog entry read per remote ref.
		`create table push_cursor (workspace_id text not null, ref text not null, last_sha text not null, last_at text not null, primary key (workspace_id, ref))`,
	},
	{
		// shared/entities.md device_workspaces.last_opened_at: orders Recent on Home.
		`alter table device_workspaces add column last_opened_at text`,
	},
	{
		// The last signed-in email and whether its session expired, for the sign-in screen.
		`create table last_sign_in (id integer primary key check (id = 1), email text not null, reason text not null)`,
	},
	{
		// shared/entities.md assignment_cursor and unseen_assignments.
		`create table assignment_cursor (workspace_id text primary key, seq integer not null)`,
		`create table unseen_assignments (workspace_id text not null, task_id text not null, task_title text not null, actor_id text not null, actor_name text not null, op_seq integer not null, at text not null, primary key (workspace_id, task_id))`,
	},
	{
		// shared/entities.md device_worktrees: what git does not keep about a worktree.
		`create table device_worktrees (workspace_id text not null, path text not null, name text not null, task_id text, created_at text not null, primary key (workspace_id, path))`,
	},
	{
		// Last GET /v1/workspaces/{id}/summaries answer per workspace, served when offline.
		`create table summaries_cache (workspace_id text primary key, body text not null, fetched_at text not null)`,
	},
}

type SQLite struct {
	db *sql.DB
}

func OpenSQLite(path string) (*SQLite, error) {
	db, err := sql.Open("sqlite", path+"?_pragma=foreign_keys(1)&_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)")
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)

	store := &SQLite{db: db}
	if err := store.migrate(context.Background()); err != nil {
		_ = db.Close()
		return nil, err
	}
	return store, nil
}

func (s *SQLite) migrate(ctx context.Context) error {
	if _, err := s.db.ExecContext(ctx, `create table if not exists schema_version (version integer primary key)`); err != nil {
		return err
	}

	var version int
	if err := s.db.QueryRowContext(ctx, `select coalesce(max(version), 0) from schema_version`).Scan(&version); err != nil {
		return err
	}
	if version > len(migrations) {
		return fmt.Errorf("localstore schema version %d is newer than supported version %d", version, len(migrations))
	}

	for version < len(migrations) {
		tx, err := s.db.BeginTx(ctx, nil)
		if err != nil {
			return err
		}
		for _, statement := range migrations[version] {
			if _, err := tx.ExecContext(ctx, statement); err != nil {
				_ = tx.Rollback()
				return err
			}
		}
		if _, err := tx.ExecContext(ctx, `insert into schema_version (version) values (?)`, version+1); err != nil {
			_ = tx.Rollback()
			return err
		}
		if err := tx.Commit(); err != nil {
			return err
		}
		version++
	}
	return nil
}

func (s *SQLite) Device(ctx context.Context) (Device, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Device{}, err
	}
	defer func() { _ = tx.Rollback() }()

	var device Device
	err = tx.QueryRowContext(ctx, `select id, name from device limit 1`).Scan(&device.ID, &device.Name)
	if err == nil {
		return device, tx.Commit()
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return Device{}, err
	}

	random := make([]byte, 16)
	if _, err := rand.Read(random); err != nil {
		return Device{}, err
	}
	device.ID = "dev-" + hex.EncodeToString(random)
	device.Name, err = os.Hostname()
	if err != nil || device.Name == "" {
		device.Name = "teamup desktop"
	}
	if _, err := tx.ExecContext(ctx,
		`insert into device (id, name, created_at) values (?, ?, ?)`,
		device.ID, device.Name, time.Now().UTC().Format(time.RFC3339),
	); err != nil {
		return Device{}, err
	}
	if err := tx.Commit(); err != nil {
		return Device{}, err
	}
	return device, nil
}

func (s *SQLite) Snapshot(ctx context.Context, workspaceID string) (Snapshot, bool, error) {
	var snapshot Snapshot
	var body, fetchedAt string
	err := s.db.QueryRowContext(ctx,
		`select seq, body, fetched_at from snapshots where workspace_id = ?`,
		workspaceID,
	).Scan(&snapshot.Seq, &body, &fetchedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return Snapshot{}, false, nil
	}
	if err != nil {
		return Snapshot{}, false, err
	}
	snapshot.Body = json.RawMessage(body)
	snapshot.FetchedAt, err = time.Parse(time.RFC3339, fetchedAt)
	if err != nil {
		return Snapshot{}, false, err
	}
	return snapshot, true, nil
}

func (s *SQLite) ReplaceSnapshot(ctx context.Context, workspaceID string, snapshot Snapshot) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	if _, err := tx.ExecContext(ctx, `
		insert into snapshots (workspace_id, seq, body, fetched_at) values (?, ?, ?, ?)
		on conflict (workspace_id) do update set
			seq = excluded.seq,
			body = excluded.body,
			fetched_at = excluded.fetched_at`,
		workspaceID, snapshot.Seq, string(snapshot.Body), snapshot.FetchedAt.UTC().Format(time.RFC3339),
	); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx,
		`delete from ops where workspace_id = ? and seq <= ?`,
		workspaceID, snapshot.Seq,
	); err != nil {
		return err
	}
	return tx.Commit()
}

func (s *SQLite) AppendOps(ctx context.Context, workspaceID string, ops []Op) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	for _, op := range ops {
		if _, err := tx.ExecContext(ctx,
			`insert or ignore into ops (workspace_id, seq, body) values (?, ?, ?)`,
			workspaceID, op.Seq, string(op.Body),
		); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (s *SQLite) OpsSince(ctx context.Context, workspaceID string, since int64) ([]Op, error) {
	rows, err := s.db.QueryContext(ctx,
		`select seq, body from ops where workspace_id = ? and seq > ? order by seq`,
		workspaceID, since,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var ops []Op
	for rows.Next() {
		var op Op
		var body string
		if err := rows.Scan(&op.Seq, &body); err != nil {
			return nil, err
		}
		op.Body = json.RawMessage(body)
		ops = append(ops, op)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return ops, nil
}

func (s *SQLite) OpCount(ctx context.Context, workspaceID string) (int, error) {
	var count int
	err := s.db.QueryRowContext(ctx,
		`select count(*) from ops where workspace_id = ?`,
		workspaceID,
	).Scan(&count)
	return count, err
}

func (s *SQLite) Head(ctx context.Context, workspaceID string) (int64, error) {
	var head int64
	err := s.db.QueryRowContext(ctx, `
		select coalesce(max(s), 0) from (
			select seq s from snapshots where workspace_id = ?
			union all
			select max(seq) from ops where workspace_id = ?
		)`, workspaceID, workspaceID).Scan(&head)
	return head, err
}

func (s *SQLite) Enqueue(ctx context.Context, workspaceID string, ops []OutboxOp) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	createdAt := time.Now().UTC().Format(time.RFC3339)
	for _, op := range ops {
		if _, err := tx.ExecContext(ctx, `
			insert or ignore into outbox (workspace_id, op_id, body, created_at)
			values (?, ?, ?, ?)`,
			workspaceID, op.ID, string(op.Body), createdAt,
		); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (s *SQLite) Outbox(ctx context.Context, workspaceID string, limit int) ([]OutboxOp, error) {
	query := `select op_id, body from outbox where workspace_id = ? order by position`
	args := []any{workspaceID}
	if limit > 0 {
		query += ` limit ?`
		args = append(args, limit)
	}
	rows, err := s.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var ops []OutboxOp
	for rows.Next() {
		var op OutboxOp
		var body string
		if err := rows.Scan(&op.ID, &body); err != nil {
			return nil, err
		}
		op.Body = json.RawMessage(body)
		ops = append(ops, op)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return ops, nil
}

func (s *SQLite) Dequeue(ctx context.Context, workspaceID string, ids []string) error {
	if len(ids) == 0 {
		return nil
	}

	var placeholders strings.Builder
	args := make([]any, 0, len(ids)+1)
	args = append(args, workspaceID)
	for i, id := range ids {
		if i > 0 {
			placeholders.WriteByte(',')
		}
		placeholders.WriteByte('?')
		args = append(args, id)
	}
	_, err := s.db.ExecContext(ctx,
		`delete from outbox where workspace_id = ? and op_id in (`+placeholders.String()+`)`,
		args...,
	)
	return err
}

func (s *SQLite) SaveMe(ctx context.Context, body json.RawMessage) error {
	_, err := s.db.ExecContext(ctx, `
		insert into me (id, body, fetched_at) values (1, ?, ?)
		on conflict (id) do update set body = excluded.body, fetched_at = excluded.fetched_at`,
		string(body), time.Now().UTC().Format(time.RFC3339),
	)
	return err
}

func (s *SQLite) Me(ctx context.Context) (json.RawMessage, bool, error) {
	var body string
	err := s.db.QueryRowContext(ctx, `select body from me where id = 1`).Scan(&body)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, err
	}
	return json.RawMessage(body), true, nil
}

func (s *SQLite) SaveSummaries(ctx context.Context, workspaceID string, body json.RawMessage) error {
	_, err := s.db.ExecContext(ctx, `
		insert into summaries_cache (workspace_id, body, fetched_at) values (?, ?, ?)
		on conflict (workspace_id) do update set body = excluded.body, fetched_at = excluded.fetched_at`,
		workspaceID, string(body), time.Now().UTC().Format(time.RFC3339),
	)
	return err
}

func (s *SQLite) Summaries(ctx context.Context, workspaceID string) (json.RawMessage, bool, error) {
	var body string
	err := s.db.QueryRowContext(ctx, `select body from summaries_cache where workspace_id = ?`, workspaceID).Scan(&body)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, err
	}
	return json.RawMessage(body), true, nil
}

func (s *SQLite) ClearMe(ctx context.Context) error {
	_, err := s.db.ExecContext(ctx, `delete from me`)
	return err
}

func (s *SQLite) SaveLastSignIn(ctx context.Context, email string) error {
	_, err := s.db.ExecContext(ctx, `
		insert into last_sign_in (id, email, reason) values (1, ?, 'active')
		on conflict (id) do update set email = excluded.email, reason = 'active'`, email)
	return err
}

func (s *SQLite) MarkSignInExpired(ctx context.Context) error {
	_, err := s.db.ExecContext(ctx, `update last_sign_in set reason = 'expired' where reason = 'active'`)
	return err
}

func (s *SQLite) LastSignIn(ctx context.Context) (string, string, bool, error) {
	var email, reason string
	err := s.db.QueryRowContext(ctx, `select email, reason from last_sign_in where id = 1`).Scan(&email, &reason)
	if errors.Is(err, sql.ErrNoRows) {
		return "", "", false, nil
	}
	if err != nil {
		return "", "", false, err
	}
	return email, reason, true, nil
}

func (s *SQLite) ClearLastSignIn(ctx context.Context) error {
	_, err := s.db.ExecContext(ctx, `delete from last_sign_in`)
	return err
}

func (s *SQLite) ClaimOwner(ctx context.Context, userID string) (bool, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return false, err
	}
	defer func() { _ = tx.Rollback() }()

	var current string
	err = tx.QueryRowContext(ctx, `select user_id from owner where id = 1`).Scan(&current)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return false, err
	}
	reset := err == nil && current != userID
	if reset {
		for _, table := range []string{"snapshots", "ops", "outbox", "assignment_cursor", "unseen_assignments", "device_worktrees", "summaries_cache"} {
			if _, err := tx.ExecContext(ctx, `delete from `+table); err != nil {
				return false, err
			}
		}
	}
	if _, err := tx.ExecContext(ctx, `
		insert into owner (id, user_id) values (1, ?)
		on conflict (id) do update set user_id = excluded.user_id`, userID); err != nil {
		return false, err
	}
	return reset, tx.Commit()
}

func (s *SQLite) WorkspaceFolder(ctx context.Context, workspaceID string) (string, bool, error) {
	device, err := s.Device(ctx)
	if err != nil {
		return "", false, err
	}
	var path string
	err = s.db.QueryRowContext(ctx,
		`select local_path from device_workspaces where device_id = ? and workspace_id = ?`,
		device.ID, workspaceID,
	).Scan(&path)
	if errors.Is(err, sql.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	return path, true, nil
}

func (s *SQLite) SetWorkspaceFolder(ctx context.Context, workspaceID, path string) error {
	device, err := s.Device(ctx)
	if err != nil {
		return err
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	// Another clone has its own reflog: its push cursors start over from a baseline.
	if _, err := tx.ExecContext(ctx,
		`delete from push_cursor where workspace_id = ? and exists (
		   select 1 from device_workspaces where device_id = ? and workspace_id = ? and local_path <> ?)`,
		workspaceID, device.ID, workspaceID, path,
	); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx,
		`insert into device_workspaces (device_id, workspace_id, local_path) values (?, ?, ?)
		 on conflict (device_id, workspace_id) do update set local_path = excluded.local_path`,
		device.ID, workspaceID, path,
	); err != nil {
		return err
	}
	return tx.Commit()
}

func (s *SQLite) TouchWorkspace(ctx context.Context, workspaceID string, at time.Time) error {
	device, err := s.Device(ctx)
	if err != nil {
		return err
	}
	_, err = s.db.ExecContext(ctx,
		`update device_workspaces set last_opened_at = ? where device_id = ? and workspace_id = ?`,
		at.UTC().Format(time.RFC3339), device.ID, workspaceID)
	return err
}

func (s *SQLite) RecentFolders(ctx context.Context) ([]RecentFolder, error) {
	device, err := s.Device(ctx)
	if err != nil {
		return nil, err
	}
	rows, err := s.db.QueryContext(ctx, `select workspace_id, local_path, last_opened_at from device_workspaces
		where device_id = ? order by last_opened_at is null, last_opened_at desc, workspace_id`, device.ID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []RecentFolder
	for rows.Next() {
		var f RecentFolder
		var at sql.NullString
		if err := rows.Scan(&f.WorkspaceID, &f.LocalPath, &at); err != nil {
			return nil, err
		}
		if at.Valid {
			t, err := time.Parse(time.RFC3339, at.String)
			if err != nil {
				return nil, err
			}
			f.LastOpenedAt = &t
		}
		out = append(out, f)
	}
	return out, rows.Err()
}

func (s *SQLite) PushCursors(ctx context.Context, workspaceID string) (map[string]PushCursor, error) {
	rows, err := s.db.QueryContext(ctx, `select ref, last_sha, last_at from push_cursor where workspace_id = ?`, workspaceID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]PushCursor{}
	for rows.Next() {
		var ref, sha, at string
		if err := rows.Scan(&ref, &sha, &at); err != nil {
			return nil, err
		}
		t, err := time.Parse(time.RFC3339, at)
		if err != nil {
			return nil, err
		}
		out[ref] = PushCursor{SHA: sha, At: t}
	}
	return out, rows.Err()
}

func (s *SQLite) AssignmentCursor(ctx context.Context, workspaceID string) (int64, bool, error) {
	var seq int64
	err := s.db.QueryRowContext(ctx, `select seq from assignment_cursor where workspace_id = ?`, workspaceID).Scan(&seq)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, false, nil
	}
	return seq, err == nil, err
}

func (s *SQLite) SetAssignmentCursor(ctx context.Context, workspaceID string, seq int64) error {
	_, err := s.db.ExecContext(ctx,
		`insert into assignment_cursor (workspace_id, seq) values (?, ?)
		 on conflict (workspace_id) do update set seq = excluded.seq`, workspaceID, seq)
	return err
}

func (s *SQLite) DeleteAssignmentCursor(ctx context.Context, workspaceID string) error {
	_, err := s.db.ExecContext(ctx, `delete from assignment_cursor where workspace_id = ?`, workspaceID)
	return err
}

func (s *SQLite) AddUnseenAssignment(ctx context.Context, a Assignment) error {
	_, err := s.db.ExecContext(ctx,
		`insert into unseen_assignments (workspace_id, task_id, task_title, actor_id, actor_name, op_seq, at) values (?, ?, ?, ?, ?, ?, ?)
		 on conflict (workspace_id, task_id) do update set task_title = excluded.task_title, actor_id = excluded.actor_id,
		   actor_name = excluded.actor_name, op_seq = excluded.op_seq, at = excluded.at`,
		a.WorkspaceID, a.TaskID, a.TaskTitle, a.ActorID, a.ActorName, a.OpSeq, a.At.UTC().Format(time.RFC3339))
	return err
}

func (s *SQLite) UnseenAssignments(ctx context.Context) ([]Assignment, error) {
	rows, err := s.db.QueryContext(ctx,
		`select workspace_id, task_id, task_title, actor_id, actor_name, op_seq, at from unseen_assignments order by op_seq`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Assignment
	for rows.Next() {
		var a Assignment
		var at string
		if err := rows.Scan(&a.WorkspaceID, &a.TaskID, &a.TaskTitle, &a.ActorID, &a.ActorName, &a.OpSeq, &at); err != nil {
			return nil, err
		}
		if a.At, err = time.Parse(time.RFC3339, at); err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

func (s *SQLite) SeeAssignment(ctx context.Context, workspaceID, taskID string) error {
	_, err := s.db.ExecContext(ctx, `delete from unseen_assignments where workspace_id = ? and task_id = ?`, workspaceID, taskID)
	return err
}

func (s *SQLite) LocalWorktrees(ctx context.Context, workspaceID string) ([]LocalWorktree, error) {
	rows, err := s.db.QueryContext(ctx,
		`select path, name, coalesce(task_id, ''), created_at from device_worktrees where workspace_id = ? order by created_at, path`, workspaceID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []LocalWorktree
	for rows.Next() {
		w := LocalWorktree{WorkspaceID: workspaceID}
		var at string
		if err := rows.Scan(&w.Path, &w.Name, &w.TaskID, &at); err != nil {
			return nil, err
		}
		if w.CreatedAt, err = time.Parse(time.RFC3339, at); err != nil {
			return nil, err
		}
		out = append(out, w)
	}
	return out, rows.Err()
}

func (s *SQLite) SaveLocalWorktree(ctx context.Context, w LocalWorktree) error {
	_, err := s.db.ExecContext(ctx,
		`insert into device_worktrees (workspace_id, path, name, task_id, created_at) values (?, ?, ?, nullif(?, ''), ?)
		 on conflict (workspace_id, path) do update set name = excluded.name, task_id = excluded.task_id`,
		w.WorkspaceID, w.Path, w.Name, w.TaskID, w.CreatedAt.UTC().Format(time.RFC3339))
	return err
}

func (s *SQLite) DeleteLocalWorktree(ctx context.Context, workspaceID, path string) error {
	_, err := s.db.ExecContext(ctx, `delete from device_worktrees where workspace_id = ? and path = ?`, workspaceID, path)
	return err
}

func (s *SQLite) SavePushCursors(ctx context.Context, workspaceID string, cursors map[string]PushCursor) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	for ref, c := range cursors {
		if _, err := tx.ExecContext(ctx,
			`insert into push_cursor (workspace_id, ref, last_sha, last_at) values (?, ?, ?, ?)
			 on conflict (workspace_id, ref) do update set last_sha = excluded.last_sha, last_at = excluded.last_at`,
			workspaceID, ref, c.SHA, c.At.UTC().Format(time.RFC3339)); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (s *SQLite) Close() error {
	return s.db.Close()
}

var _ Store = (*SQLite)(nil)
