-- Workspaces, integrations and agents. See shared/entities.md.
-- device_workspaces lives in the desktop's local SQLite only and is not created here.

-- +goose Up
create table workspaces (
  id text primary key,
  org_id text not null references organizations (id) on delete cascade,
  name text not null,
  repo_url text,
  default_branch text not null default 'main',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index workspaces_org_id_idx on workspaces (org_id);

create table workspace_memberships (
  workspace_id text not null references workspaces (id) on delete cascade,
  user_id text not null references users (id) on delete cascade,
  role text not null check (role in ('owner', 'admin', 'member', 'guest')),
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);
create index workspace_memberships_user_id_idx on workspace_memberships (user_id);

create table integrations (
  id text primary key,
  org_id text not null references organizations (id) on delete cascade,
  kind text not null check (kind in ('github', 'linear', 'slack')),
  name text not null,
  detail text,
  config jsonb not null default '{}',
  credentials_enc bytea,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index integrations_org_id_idx on integrations (org_id);

create table agents (
  id text primary key,
  org_id text not null references organizations (id) on delete cascade,
  name text not null,
  initials text not null,
  provider text not null,
  model text not null,
  label text,
  system_prompt text,
  -- Nullable, so deleting the creator keeps the agent.
  created_by text references users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index agents_org_id_idx on agents (org_id);

-- +goose Down
drop table agents;
drop table integrations;
drop table workspace_memberships;
drop table workspaces;
