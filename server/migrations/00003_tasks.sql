-- Tasks and their satellites. See shared/entities.md.

-- +goose Up
create table tasks (
  id text primary key,
  workspace_id text not null references workspaces (id) on delete cascade,
  seq integer not null,
  title text not null,
  description text not null default '',
  status text not null check (status in ('backlog', 'in_progress', 'review', 'completed')),
  progress integer not null default 0 check (progress between 0 and 100),
  branch text,
  -- Actor id: a user or an agent, so no foreign key.
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint tasks_workspace_seq_key unique (workspace_id, seq)
);
create index tasks_workspace_status_idx on tasks (workspace_id, status);
create index tasks_workspace_updated_at_idx on tasks (workspace_id, updated_at desc);

create table task_assignees (
  task_id text not null references tasks (id) on delete cascade,
  actor_id text not null,
  actor_kind text not null check (actor_kind in ('user', 'agent')),
  created_at timestamptz not null default now(),
  primary key (task_id, actor_id)
);
create index task_assignees_actor_id_idx on task_assignees (actor_id);

create table task_checklist_items (
  id text primary key,
  task_id text not null references tasks (id) on delete cascade,
  text text not null,
  done boolean not null default false,
  position integer not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index task_checklist_items_task_position_idx on task_checklist_items (task_id, position);

create table task_files (
  task_id text not null references tasks (id) on delete cascade,
  file_path text not null,
  created_at timestamptz not null default now(),
  primary key (task_id, file_path)
);

create table task_changes (
  id text primary key,
  task_id text not null references tasks (id) on delete cascade,
  file_path text not null,
  summary text not null,
  additions integer not null default 0,
  deletions integer not null default 0,
  created_at timestamptz not null default now()
);
create index task_changes_task_id_idx on task_changes (task_id);

create table task_tests (
  id text primary key,
  task_id text not null references tasks (id) on delete cascade,
  name text not null,
  status text not null check (status in ('pass', 'fail', 'running', 'queued')),
  created_at timestamptz not null default now()
);
create index task_tests_task_id_idx on task_tests (task_id);

create table pull_requests (
  id text primary key,
  workspace_id text not null references workspaces (id) on delete cascade,
  number integer not null,
  title text not null,
  state text not null check (state in ('open', 'draft', 'merged')),
  author_id text not null,
  task_id text references tasks (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint pull_requests_workspace_number_key unique (workspace_id, number)
);

-- +goose Down
drop table pull_requests;
drop table task_tests;
drop table task_changes;
drop table task_files;
drop table task_checklist_items;
drop table task_assignees;
drop table tasks;
