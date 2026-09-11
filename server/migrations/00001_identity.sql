-- Identity and tenancy. See shared/entities.md.

-- +goose Up
create table users (
  id text primary key,
  email text not null,
  name text not null,
  initials text not null,
  title text,
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint users_email_key unique (email),
  constraint users_email_lowercase check (email = lower(email))
);

create table identities (
  id text primary key,
  user_id text not null references users (id) on delete cascade,
  provider text not null check (provider in ('github', 'google')),
  provider_user_id text not null,
  provider_login text,
  access_token_enc bytea,
  refresh_token_enc bytea,
  token_expires_at timestamptz,
  scopes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint identities_provider_user_key unique (provider, provider_user_id)
);
create index identities_user_id_idx on identities (user_id);

create table device_sessions (
  id text primary key,
  user_id text not null references users (id) on delete cascade,
  device_id text not null,
  device_name text,
  refresh_token_hash text not null,
  user_agent text,
  last_seen_at timestamptz not null,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  constraint device_sessions_refresh_token_hash_key unique (refresh_token_hash)
);
create index device_sessions_user_device_idx on device_sessions (user_id, device_id);

create table login_sessions (
  id text primary key,
  provider text not null check (provider in ('github', 'google')),
  redirect_uri text not null,
  client_state text not null,
  code_challenge text not null,
  auth_code_hash text,
  user_id text references users (id) on delete cascade,
  consumed_at timestamptz,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index login_sessions_expires_at_idx on login_sessions (expires_at);

create table organizations (
  id text primary key,
  name text not null,
  slug text not null,
  license_kind text not null default 'standard' check (license_kind in ('standard', 'enterprise')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint organizations_slug_key unique (slug)
);

create table org_memberships (
  org_id text not null references organizations (id) on delete cascade,
  user_id text not null references users (id) on delete cascade,
  role text not null check (role in ('owner', 'admin', 'member', 'guest')),
  created_at timestamptz not null default now(),
  primary key (org_id, user_id)
);
create index org_memberships_user_id_idx on org_memberships (user_id);

create table invitations (
  id text primary key,
  org_id text not null references organizations (id) on delete cascade,
  email text not null check (email = lower(email)),
  role text not null check (role in ('owner', 'admin', 'member', 'guest')),
  token_hash text not null,
  invited_by text not null references users (id) on delete cascade,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  accepted_by text references users (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint invitations_token_hash_key unique (token_hash)
);
create unique index invitations_pending_org_email_key on invitations (org_id, email) where accepted_at is null;

-- +goose Down
drop table invitations;
drop table org_memberships;
drop table organizations;
drop table login_sessions;
drop table device_sessions;
drop table identities;
drop table users;
