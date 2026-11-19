-- AI summaries, attention items and CLI-backed agent runs.
-- See shared/entities.md (agent_runs, summaries, attention_items).

-- +goose Up
alter table agent_runs alter column agent_id drop not null;
alter table agent_runs add column cli text;
alter table agent_runs add column branch text;
alter table agent_runs add column started_by text references users (id) on delete set null;
alter table agent_runs add column diffstat jsonb;
alter table agent_runs add column last_activity_at timestamptz;

create table summaries (
  id text primary key,
  workspace_id text not null references workspaces (id) on delete cascade,
  scope text not null check (scope in ('agent', 'branch', 'team')),
  subject_id text not null,
  headline text not null,
  content jsonb not null,
  status text not null check (status in ('fresh', 'stale', 'failed')),
  input_hash text,
  source_seq bigint not null default 0,
  dirty_at timestamptz,
  model text,
  tokens_in integer not null default 0,
  tokens_out integer not null default 0,
  error text,
  generated_at timestamptz,
  constraint summaries_workspace_scope_subject_key unique (workspace_id, scope, subject_id)
);
create index summaries_workspace_status_idx on summaries (workspace_id, status);

create table attention_items (
  id text primary key,
  workspace_id text not null references workspaces (id) on delete cascade,
  kind text not null check (kind in ('agent_waiting', 'agent_blocked', 'pr_unreviewed', 'task_stalled')),
  reason text not null,
  source_type text not null,
  source_id text not null,
  severity text not null check (severity in ('low', 'medium', 'high')),
  created_at timestamptz not null,
  resolved_at timestamptz
);
create unique index attention_items_open_key on attention_items (workspace_id, kind, source_type, source_id)
  where resolved_at is null;

-- +goose Down
drop table attention_items;
drop table summaries;
delete from agent_runs where agent_id is null;
alter table agent_runs drop column last_activity_at;
alter table agent_runs drop column diffstat;
alter table agent_runs drop column started_by;
alter table agent_runs drop column branch;
alter table agent_runs drop column cli;
alter table agent_runs alter column agent_id set not null;
