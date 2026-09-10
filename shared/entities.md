# Entities Schema

Normative database schema for teamup. Supports both PostgreSQL (server) and SQLite (desktop local-first).

## Schema Conventions

- **IDs**: `bigserial` (Postgres) / `INTEGER PRIMARY KEY` (SQLite) for auto-increment, or `text` with `cuid()` default
- **Timestamps**: `created_at` with `DEFAULT NOW()`, `updated_at` with trigger/app-level update
- **Soft deletes**: `deleted_at TIMESTAMPTZ NULL` where applicable
- **camelCase JSON**: All JSON responses use camelCase, database uses snake_case

## Core Entities

### users

```sql
CREATE TABLE users (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::TEXT,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  avatar_url TEXT,
  provider TEXT NOT NULL, -- 'github', 'google'
  provider_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(provider, provider_id)
);

CREATE INDEX idx_users_email ON users(email);
CREATE INDEX idx_users_provider ON users(provider, provider_id);
```

### orgs

Organizations for workspace grouping and billing.

```sql
CREATE TABLE orgs (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::TEXT,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  avatar_url TEXT,
  license_kind TEXT NOT NULL DEFAULT 'standard', -- 'standard', 'enterprise'
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_orgs_slug ON orgs(slug);
```

### org_members

```sql
CREATE TABLE org_members (
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member', -- 'owner', 'admin', 'member'
  invited_by TEXT REFERENCES users(id),
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (org_id, user_id)
);

CREATE INDEX idx_org_members_user ON org_members(user_id);
```

### workspaces

```sql
CREATE TABLE workspaces (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::TEXT,
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  repo_url TEXT,
  default_branch TEXT NOT NULL DEFAULT 'main',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_workspaces_org ON workspaces(org_id);
```

### workspace_members

Explicit membership for workspace visibility.

```sql
CREATE TABLE workspace_members (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member', -- 'admin', 'member'
  added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (workspace_id, user_id)
);

CREATE INDEX idx_workspace_members_user ON workspace_members(user_id);
```

### agents

Agent profiles (Claude, GPT, etc.) available to workspaces.

```sql
CREATE TABLE agents (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::TEXT,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  provider TEXT NOT NULL, -- 'claude', 'openai', 'gemini'
  model TEXT NOT NULL,
  label TEXT,
  config JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_agents_workspace ON agents(workspace_id);
```

### tasks

```sql
CREATE TABLE tasks (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::TEXT,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'backlog', -- 'backlog', 'in_progress', 'review', 'completed'
  progress INTEGER NOT NULL DEFAULT 0 CHECK (progress >= 0 AND progress <= 100),
  branch TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX idx_tasks_workspace ON tasks(workspace_id);
CREATE INDEX idx_tasks_status ON tasks(workspace_id, status);
```

### task_participants

```sql
CREATE TABLE task_participants (
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL, -- user_id or agent_id
  member_kind TEXT NOT NULL, -- 'human', 'agent'
  added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (task_id, member_id)
);

CREATE INDEX idx_task_participants_member ON task_participants(member_id);
```

### task_files

Files associated with a task.

```sql
CREATE TABLE task_files (
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  file_path TEXT NOT NULL,
  added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (task_id, file_path)
);
```

### threads

Conversation threads with visibility rules.

```sql
CREATE TABLE threads (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::TEXT,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, -- 'project', 'task', 'file', 'member', 'chat'
  subject_id TEXT, -- task_id, file_path, member_id, chat_session_id, NULL for project
  owner_id TEXT REFERENCES users(id), -- for 'chat' threads
  visibility TEXT NOT NULL DEFAULT 'workspace', -- 'workspace', 'private', 'shared'
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_threads_workspace ON threads(workspace_id);
CREATE INDEX idx_threads_subject ON threads(kind, subject_id);
CREATE INDEX idx_threads_owner ON threads(owner_id);
```

**Visibility Rules**:
- `workspace`: All workspace members can see
- `private`: Only owner can see (requires enterprise license)
- `shared`: Owner + explicitly shared users (requires enterprise license)

### thread_participants

For `shared` threads, explicit participant list.

```sql
CREATE TABLE thread_participants (
  thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (thread_id, user_id)
);

CREATE INDEX idx_thread_participants_user ON thread_participants(user_id);
```

### messages

```sql
CREATE TABLE messages (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::TEXT,
  thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  author_id TEXT NOT NULL, -- user_id or agent_id
  author_kind TEXT NOT NULL, -- 'human', 'agent'
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_messages_thread ON messages(thread_id, created_at DESC);
```

### events

Activity feed events.

```sql
CREATE TABLE events (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::TEXT,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  actor_id TEXT NOT NULL, -- user_id or agent_id
  actor_kind TEXT NOT NULL, -- 'human', 'agent'
  event_type TEXT NOT NULL, -- 'task_created', 'file_modified', 'pr_opened', etc.
  text TEXT NOT NULL,
  task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  file_path TEXT,
  pr_number INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_events_workspace ON events(workspace_id, created_at DESC);
CREATE INDEX idx_events_task ON events(task_id);
```

### pull_requests

```sql
CREATE TABLE pull_requests (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  title TEXT NOT NULL,
  state TEXT NOT NULL, -- 'open', 'draft', 'merged', 'closed'
  author_id TEXT REFERENCES users(id),
  task_id TEXT REFERENCES tasks(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  merged_at TIMESTAMPTZ,
  PRIMARY KEY (workspace_id, number)
);

CREATE INDEX idx_prs_workspace ON pull_requests(workspace_id);
CREATE INDEX idx_prs_task ON pull_requests(task_id);
```

### oplog

Operation log for sync (Fase 4).

```sql
CREATE TABLE oplog (
  seq BIGSERIAL PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  op_type TEXT NOT NULL, -- 'insert', 'update', 'delete'
  table_name TEXT NOT NULL,
  record_id TEXT NOT NULL,
  data JSONB NOT NULL,
  author_id TEXT, -- user_id or agent_id
  client_id TEXT, -- for idempotency
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_oplog_workspace_seq ON oplog(workspace_id, seq);
CREATE INDEX idx_oplog_client ON oplog(client_id) WHERE client_id IS NOT NULL;
```

### agent_runs (scaffolding for Fase 6)

```sql
CREATE TABLE agent_runs (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::TEXT,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'running', -- 'running', 'completed', 'failed', 'cancelled'
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  error TEXT
);

CREATE INDEX idx_agent_runs_workspace ON agent_runs(workspace_id);
CREATE INDEX idx_agent_runs_agent ON agent_runs(agent_id);
CREATE INDEX idx_agent_runs_task ON agent_runs(task_id);
```

### sessions (OAuth)

```sql
CREATE TABLE sessions (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::TEXT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  refresh_token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_used_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_sessions_user ON sessions(user_id);
CREATE INDEX idx_sessions_expires ON sessions(expires_at);
```

## Migrations

Use `goose` for migrations in `server/migrations/`. Each migration is numbered:

```
001_create_users.sql
002_create_orgs.sql
003_create_workspaces.sql
...
```

## Query Generation

Use `sqlc` for type-safe queries in `server/queries/`. Config in `sqlc.yaml`:

```yaml
version: "2"
sql:
  - schema: "migrations"
    queries: "queries"
    engine: "postgresql"
    gen:
      go:
        package: "db"
        out: "internal/db"
        emit_json_tags: true
        json_tags_case_style: "camel"
```

## Local-First (Desktop)

SQLite schema is identical structure. Desktop maintains:
- Full local replica of user's visible workspaces
- `last_seq` per workspace for sync
- Outbox table for pending mutations

```sql
CREATE TABLE sync_state (
  workspace_id TEXT PRIMARY KEY,
  last_seq INTEGER NOT NULL DEFAULT 0,
  last_synced_at INTEGER NOT NULL
);

CREATE TABLE outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id TEXT NOT NULL,
  op_type TEXT NOT NULL,
  table_name TEXT NOT NULL,
  record_id TEXT NOT NULL,
  data TEXT NOT NULL, -- JSON
  created_at INTEGER NOT NULL
);
```
