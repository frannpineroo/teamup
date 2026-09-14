-- Threads and messages: the single message system and its privacy boundary.
-- See shared/entities.md.

-- +goose Up
create table threads (
  id text primary key,
  workspace_id text not null references workspaces (id) on delete cascade,
  kind text not null check (kind in ('project', 'task', 'file', 'member', 'chat')),
  subject_id text,
  title text,
  visibility text not null check (visibility in ('private', 'team', 'org')),
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- project and chat threads have no subject; task, file and member threads always do.
  constraint threads_subject_shape check ((kind in ('project', 'chat')) = (subject_id is null))
);
-- One canonical thread per subject for every kind except chat. NULLS NOT DISTINCT makes
-- the project thread (null subject) unique per workspace as well.
create unique index threads_workspace_kind_subject_key
  on threads (workspace_id, kind, subject_id) nulls not distinct
  where kind <> 'chat';
create index threads_workspace_kind_idx on threads (workspace_id, kind);

create table thread_participants (
  thread_id text not null references threads (id) on delete cascade,
  actor_id text not null,
  actor_kind text not null check (actor_kind in ('user', 'agent')),
  role text not null check (role in ('owner', 'watcher')),
  created_at timestamptz not null default now(),
  primary key (thread_id, actor_id)
);
create index thread_participants_actor_id_idx on thread_participants (actor_id);

create table messages (
  id text primary key,
  thread_id text not null references threads (id) on delete cascade,
  author_id text not null,
  author_kind text not null check (author_kind in ('user', 'agent')),
  body text not null,
  created_at timestamptz not null default now(),
  edited_at timestamptz
);
create index messages_thread_created_at_idx on messages (thread_id, created_at);

create table thread_contexts (
  thread_id text not null references threads (id) on delete cascade,
  kind text not null check (kind in ('file', 'mcp')),
  value text not null,
  created_at timestamptz not null default now(),
  primary key (thread_id, kind, value)
);

create table chat_configs (
  thread_id text primary key references threads (id) on delete cascade,
  agent_id text references agents (id) on delete set null,
  model text,
  branch text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table thread_reads (
  thread_id text not null references threads (id) on delete cascade,
  user_id text not null references users (id) on delete cascade,
  last_read_at timestamptz not null,
  created_at timestamptz not null default now(),
  primary key (thread_id, user_id)
);

-- +goose Down
drop table thread_reads;
drop table chat_configs;
drop table thread_contexts;
drop table messages;
drop table thread_participants;
drop table threads;
