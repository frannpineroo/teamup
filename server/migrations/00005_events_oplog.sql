-- Events, review decisions, the sync oplog and agent-run scaffolding.
-- See shared/entities.md.

-- +goose Up
create table events (
  id text primary key,
  workspace_id text not null references workspaces (id) on delete cascade,
  actor_id text not null,
  actor_kind text not null check (actor_kind in ('user', 'agent')),
  verb text not null,
  text text not null,
  task_id text references tasks (id) on delete set null,
  file_path text,
  payload jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index events_workspace_created_at_idx on events (workspace_id, created_at desc);

create table review_decisions (
  id text primary key,
  workspace_id text not null references workspaces (id) on delete cascade,
  file_path text not null,
  commit_sha text not null,
  decision text not null check (decision in ('accepted', 'rejected')),
  actor_id text not null,
  note text,
  created_at timestamptz not null default now()
);
create index review_decisions_workspace_file_idx on review_decisions (workspace_id, file_path);

create table oplog (
  seq bigserial primary key,
  workspace_id text not null references workspaces (id) on delete cascade,
  entity_type text not null,
  entity_id text not null,
  op text not null,
  payload jsonb not null,
  actor_id text not null,
  actor_kind text not null check (actor_kind in ('user', 'agent')),
  client_id text,
  idempotency_key text,
  created_at timestamptz not null default now(),
  constraint oplog_workspace_idempotency_key unique (workspace_id, idempotency_key)
);
create index oplog_workspace_seq_idx on oplog (workspace_id, seq);

create table agent_runs (
  id text primary key,
  workspace_id text not null references workspaces (id) on delete cascade,
  agent_id text not null references agents (id) on delete cascade,
  thread_id text references threads (id) on delete set null,
  task_id text references tasks (id) on delete set null,
  status text not null check (status in ('queued', 'running', 'paused', 'succeeded', 'failed', 'cancelled')),
  worktree_path text,
  error text,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index agent_runs_workspace_status_idx on agent_runs (workspace_id, status);
create index agent_runs_agent_id_idx on agent_runs (agent_id);

-- +goose Down
drop table agent_runs;
drop table oplog;
drop table review_decisions;
drop table events;
