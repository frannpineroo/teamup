# teamup entity model (normative)

This is the single source of truth for entity shapes and enums. Three implementations
mirror it and must not drift:

- `server/internal/domain` (Go) + `server/migrations` (Postgres DDL)
- `desktop/internal/localstore` (Go): keeps the server snapshot as a document, the oplog tail and an outbox in local SQLite; it never applies ops, so it cannot drift from this model
- `frontend/src/domain/types.ts` (TypeScript)

Conventions (same spirit as the repo's Prisma rules, applied to hand-written SQL):

- Every table has `created_at timestamptz not null default now()`; mutable tables also
  have `updated_at timestamptz not null default now()`.
- Primary keys are opaque text ids (ULID-like, generated client-side or server-side).
  Join tables use composite primary keys.
- Every foreign key is declared explicitly with `on delete cascade` unless noted.
- Every column used in a `where` or `order by` on a hot path has an index.
- Uniqueness is expressed as a constraint, never assumed by convention.

JSON field names are `camelCase` on the wire and `snake_case` in SQL.

## Enums

| Enum | Values |
| --- | --- |
| `ActorKind` | `user`, `agent` |
| `OrgRole` | `owner`, `admin`, `member`, `guest` |
| `LicenseKind` | `standard`, `enterprise` |
| `Provider` | `github`, `google`, `email` |
| `PresenceState` | `active`, `away`, `idle`, `working`, `paused`, `review` |
| `TaskStatus` | `backlog`, `in_progress`, `review`, `completed` |
| `TaskPriority` | `none`, `low`, `medium`, `high`, `urgent` |
| `LabelColor` | `gray`, `red`, `orange`, `yellow`, `green`, `blue`, `purple`, `pink` |
| `TestStatus` | `pass`, `fail`, `running`, `queued` |
| `ThreadKind` | `project`, `task`, `file`, `member`, `chat` |
| `ThreadVisibility` | `private`, `team`, `org` |
| `ThreadRole` | `owner`, `watcher` |
| `ContextKind` | `file`, `mcp` |
| `ReviewDecisionKind` | `accepted`, `rejected` |
| `PrState` | `open`, `draft`, `merged`, `closed` |
| `AgentRunStatus` | `queued`, `running`, `paused`, `succeeded`, `failed`, `cancelled` |
| `SummaryScope` | `agent`, `branch`, `team` |
| `SummaryStatus` | `fresh`, `stale`, `failed` |
| `AttentionKind` | `agent_waiting`, `agent_blocked`, `pr_unreviewed`, `task_stalled` |
| `Severity` | `low`, `medium`, `high` |
| `SourceType` | `agent_run`, `branch`, `pr`, `message`, `task` |

## Identity and tenancy

### `users`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | text pk | |
| `email` | text unique not null | lowercased |
| `name` | text not null | |
| `initials` | text not null | derived at signup, editable |
| `title` | text null | e.g. "Developer" |
| `avatar_url` | text null | |
| `created_at` / `updated_at` | timestamptz | |

### `identities`

One row per sign-in method of a user (`github`, `google`, `email`). A user may link all
three; the link is the verified email.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | text pk | |
| `user_id` | text fk -> users.id | cascade |
| `provider` | text not null | `github` \| `google` \| `email` |
| `provider_user_id` | text not null | |
| `provider_login` | text null | GitHub handle |
| `access_token_enc` | bytea null | AES-GCM, key from `TEAMUP_ENCRYPTION_KEY` |
| `refresh_token_enc` | bytea null | |
| `token_expires_at` | timestamptz null | |
| `scopes` | text null | space separated |

Constraints: `unique (provider, provider_user_id)`, `index (user_id)`. For `email`,
`provider_user_id` is the lowercased email and the token columns are null.

### `device_sessions`

Refresh tokens are rotating and stored only as a SHA-256 hash.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | text pk | |
| `user_id` | text fk -> users.id | cascade |
| `device_id` | text not null | stable per install |
| `device_name` | text null | |
| `refresh_token_hash` | text not null | sha256 hex of the opaque token |
| `user_agent` | text null | |
| `last_seen_at` | timestamptz not null | |
| `expires_at` | timestamptz not null | |
| `revoked_at` | timestamptz null | set on rotation reuse or logout |

Constraints: `unique (refresh_token_hash)`, `index (user_id, device_id)`.

Reuse of an already-rotated refresh token revokes the whole device session chain.

### `login_sessions`

Short-lived state for the OAuth broker flow (see `api.md`). Not exposed to clients.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | text pk | doubles as the provider `state` |
| `provider` | text not null | |
| `redirect_uri` | text not null | must be `http://127.0.0.1:<port>/callback` |
| `client_state` | text not null | echoed back to the desktop |
| `code_challenge` | text not null | S256 |
| `auth_code_hash` | text null | set after provider callback |
| `user_id` | text null | set after provider callback |
| `consumed_at` | timestamptz null | |
| `expires_at` | timestamptz not null | 10 minutes |

### `email_login_codes`

One-time sign-in codes sent by email (see `api.md`). Not exposed to clients; rows older than
24 hours are deleted.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | text pk | |
| `email` | text not null | lowercased |
| `code_hash` | text not null | sha256 hex of `email:CODE` |
| `ip` | text not null | `RemoteAddr` host |
| `attempts` | integer not null default 0 | dead at 3 |
| `expires_at` | timestamptz not null | 5 minutes |
| `consumed_at` | timestamptz null | set on success or when a newer code is sent |
| `created_at` | timestamptz not null | |

Indexes: `index (email, created_at)`, `index (ip, created_at)`.

### `organizations`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | text pk | |
| `name` | text not null | |
| `slug` | text unique not null | |
| `license_kind` | text not null default `'standard'` | replaces the prototype's `TeamLicense` |

### `org_memberships`

| Column | Type | Notes |
| --- | --- | --- |
| `org_id` | text fk -> organizations.id | cascade |
| `user_id` | text fk -> users.id | cascade |
| `role` | text not null | `OrgRole` |

Primary key `(org_id, user_id)`; `index (user_id)`.

### `invitations`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | text pk | |
| `org_id` | text fk -> organizations.id | cascade |
| `email` | text not null | lowercased |
| `role` | text not null | |
| `token_hash` | text unique not null | |
| `invited_by` | text fk -> users.id | |
| `expires_at` | timestamptz not null | |
| `accepted_at` | timestamptz null | |
| `accepted_by` | text fk -> users.id null | |
| `workspace_id` | text fk -> workspaces.id null | cascade; null only on invitations accepted before migration 00007 |
| `revoked_at` | timestamptz null | |
| `declined_at` | timestamptz null | set when the invitee declines |

Constraints: `unique (workspace_id, email) where accepted_at is null and revoked_at is null
and declined_at is null`.
An invitation is to a workspace (shown as a "project" in the UI); accepting it adds the user
to the workspace and, when missing, to its org.

## Workspaces

The UI calls a workspace a **project** and never shows the org: each user's projects live in
their personal org (see `shared/api.md`, Projects).

### `workspaces`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | text pk | |
| `org_id` | text fk -> organizations.id | cascade |
| `name` | text not null | |
| `repo_url` | text null | |
| `default_branch` | text not null default `'main'` | |

`index (org_id)`.

### `workspace_memberships`

Primary key `(workspace_id, user_id)`, `role` uses `OrgRole`, `index (user_id)`.

### `device_workspaces`

The clone path is per device, never a workspace property.

| Column | Type | Notes |
| --- | --- | --- |
| `device_id` | text not null | |
| `workspace_id` | text fk -> workspaces.id | cascade |
| `local_path` | text not null | |
| `last_indexed_at` | timestamptz null | |
| `last_opened_at` | text null | RFC 3339; set when the project is opened or linked on this device, orders Recent on Home |

Primary key `(device_id, workspace_id)`. Lives in the **local SQLite only**; the server
does not need to know where a user keeps their checkout.

### `push_cursor`

The newest reflog entry the desktop has read for each remote-tracking ref of a workspace's
linked clone, so each push becomes one `git.push` op (phase 6c).

| Column | Type | Notes |
| --- | --- | --- |
| `workspace_id` | text not null | |
| `ref` | text not null | e.g. `refs/remotes/origin/main` |
| `last_sha` | text not null | sha of that entry; empty when the ref had no reflog |
| `last_at` | text not null | its reflog time, RFC 3339, second precision |

Primary key `(workspace_id, ref)`. Lives in the **local SQLite only**. Linking another folder
to the workspace deletes its rows; with no rows, the next read only records a baseline. Every
read also stores a row with an empty `ref`, which marks the baseline as taken even when the
clone has no remote refs yet.

### `assignment_cursor`

The last op seq the desktop has read in each workspace looking for tasks assigned to the user
(phase 13). `GET /v1/workspaces/{id}/ops?since={seq}` of every project the user is in.

| Column | Type | Notes |
| --- | --- | --- |
| `workspace_id` | text pk | |
| `seq` | integer not null | |

Lives in the **local SQLite only**. With no row, the next read only records the head, so old
assignments never alert. A 403 or 404 deletes the row.

### `unseen_assignments`

Tasks someone else assigned to the user that they have not opened on this device (phase 13).

| Column | Type | Notes |
| --- | --- | --- |
| `workspace_id` | text not null | |
| `task_id` | text not null | |
| `task_title` | text not null | from `task.create`; empty for `task.assign`, which does not carry it |
| `actor_id` | text not null | who assigned it |
| `actor_name` | text not null | empty when the members could not be read |
| `op_seq` | integer not null | |
| `at` | text not null | the op's time, RFC 3339 |

Primary key `(workspace_id, task_id)`. Lives in the **local SQLite only**, per device. Signing
in with another account deletes both tables' rows.

### `device_worktrees`

What git does not keep about each worktree of a workspace's clone on this device. `git worktree
list` of the clone is the source of truth: a row with no folder is dropped when the list is
read, and a worktree with no row shows up as loose, named after its folder.

| Column | Type | Notes |
| --- | --- | --- |
| `workspace_id` | text not null | |
| `path` | text not null | the worktree's folder |
| `name` | text not null | the name shown; renaming never touches the branch |
| `task_id` | text null | the task it is for; null for a loose worktree |
| `created_at` | text not null | RFC 3339 |

Primary key `(workspace_id, path)`. Lives in the **local SQLite only**. The clone itself has no
row. Signing in with another account deletes the rows.

### `summaries_cache`

The last successful `GET /summaries` response of each workspace, returned instead when the
request fails with a network or server error.

| Column | Type | Notes |
| --- | --- | --- |
| `workspace_id` | text primary key | |
| `body` | text not null | the response JSON as received |
| `fetched_at` | text not null | RFC 3339 |

Lives in the **local SQLite only**. Signing in with another account deletes the rows.

### `integrations`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | text pk | |
| `org_id` | text fk -> organizations.id | cascade |
| `kind` | text not null | `github` \| `linear` \| `slack` |
| `name` | text not null | |
| `detail` | text null | display string, e.g. "8 open" |
| `config` | jsonb not null default `'{}'` | |
| `credentials_enc` | bytea null | AES-GCM |

## Agents

An agent is its own entity, not a `User` with a flag. The prototype's `Member` type
conflated identity, presence and agent config; those are three tables now.

### `agents`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | text pk | |
| `org_id` | text fk -> organizations.id | cascade |
| `name` | text not null | |
| `initials` | text not null | |
| `provider` | text not null | `Claude`, `Codex`, `Gemini`, ... |
| `model` | text not null | |
| `label` | text null | |
| `system_prompt` | text null | |
| `created_by` | text fk -> users.id null | |

`index (org_id)`.

## Presence (ephemeral, never in Postgres)

Presence is held in the WS hub's memory with a TTL and mirrored into local SQLite so the
UI can render instantly on cold start. It expires; it is not history.

```
Presence {
  workspaceId  string
  actorId      string
  actorKind    ActorKind
  state        PresenceState
  activity     string
  progress     int?          // 0-100, agents only
  currentTaskId string?
  filePath     string?       // "is editing X", fed by the desktop GitService
  worktrees    PresenceWorktree[]?  // the user's worktrees on their device
  updatedAt    timestamp
  expiresAt    timestamp     // updatedAt + 15s; heartbeat every 5s
}

PresenceWorktree {
  name     string
  branch   string          // empty on a detached HEAD
  taskId   string?         // absent on a loose worktree
  working  bool            // an agent runs in it
  waiting  bool            // its agents wait for input, none is working
}
```

## Tasks

### `tasks`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | text pk | |
| `workspace_id` | text fk -> workspaces.id | cascade |
| `seq` | integer not null | human-facing number, per workspace |
| `title` | text not null | |
| `description` | text not null default `''` | |
| `status` | text not null | `TaskStatus` |
| `progress` | integer not null default 0 | 0-100 |
| `branch` | text null | |
| `priority` | text not null default `'none'` | `TaskPriority` |
| `due_date` | date null | date only, no time or zone |
| `created_by` | text not null | actor id |
| `created_at` / `updated_at` | timestamptz | |

Constraints: `unique (workspace_id, seq)`, `index (workspace_id, status)`,
`index (workspace_id, updated_at desc)`.

### `task_assignees`

Primary key `(task_id, actor_id)`; columns `actor_kind`, `created_at`. `index (actor_id)`.
Polymorphic by design: an assignee is a user or an agent.

### `labels`

The project's label catalog. Any member who can write creates labels (also by typing a new
name on a task); project admins rename, recolor and delete them.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | text pk | |
| `workspace_id` | text fk -> workspaces.id | cascade |
| `name` | text not null | trimmed, 1-40 characters |
| `color` | text not null | `LabelColor` |
| `created_by` | text not null | actor id |
| `created_at` | timestamptz | |

Constraints: `unique (workspace_id, lower(name))`.

### `task_labels`

Primary key `(task_id, label_id)`; `task_id` fk -> tasks.id cascade, `label_id` fk ->
labels.id cascade; column `created_at`. `index (label_id)`.

### `task_checklist_items`

Replaces the prototype's `remaining: string[]`.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | text pk | |
| `task_id` | text fk -> tasks.id | cascade |
| `text` | text not null | |
| `done` | boolean not null default false | |
| `position` | integer not null | |

`index (task_id, position)`.

### `task_files`

Replaces `files: string[]`. Primary key `(task_id, file_path)`.

### `task_changes` and `task_tests`

Derived, cached summaries surfaced in task detail. Both keyed by `task_id` with
`index (task_id)`.

- `task_changes` (`id`, `task_id`, `file_path`, `summary`, `additions`, `deletions`)
- `task_tests` (`id`, `task_id`, `name`, `status`)

### `pull_requests`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | text pk | |
| `workspace_id` | text fk | cascade |
| `number` | integer not null | |
| `title` | text not null | |
| `state` | text not null | `PrState` |
| `author_id` | text not null | |
| `task_id` | text fk -> tasks.id null | `on delete set null` |
| `branch` | text not null | head branch of the PR |
| `base` | text not null | branch the PR merges into |
| `head_sha` | text not null | last known commit of `branch` on origin; `git.push` moves it |
| `created_at` | timestamptz not null | |
| `updated_at` | timestamptz not null | |

Constraints: `unique (workspace_id, number)`; one `open`/`draft` PR per task: partial unique
index `(task_id) where state in ('open','draft')`.

## Threads and messages

The prototype had four parallel message systems: `task.conversation`,
`workspace.projectThread`, `chatSession.messages`, and `projectFile.activity[]` (which
stored strings truncated to 72 chars). All four collapse into `threads` + `messages`.

### `threads`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | text pk | |
| `workspace_id` | text fk -> workspaces.id | cascade |
| `kind` | text not null | `ThreadKind` |
| `subject_id` | text null | task id, file path, or member id; null for `project` |
| `title` | text null | chat titles |
| `visibility` | text not null | `ThreadVisibility` |
| `created_by` | text not null | |

Constraints: `unique (workspace_id, kind, subject_id)` for the non-chat kinds, so a task
or file has exactly one canonical thread. Chat threads have a null `subject_id` and are
identified by id. `index (workspace_id, kind)`.

Every workspace has exactly one `project` thread, its General channel: id
`thread-general-<workspaceId>`, title `General`, visibility `team`, `created_by` the
workspace owner. The server creates it (the seed for new workspaces, migration 00006 for
existing ones); clients never create it. Being a workspace member is being in General: it
has no participants to manage.

A `chat` thread with a title is a group; without a title it is a one-to-one chat between
exactly two people.

### `thread_participants`

Primary key `(thread_id, actor_id)`; columns `actor_kind`, `role`, `created_at`.

A group with participants always has an owner: when the only owner leaves or is removed,
the oldest remaining participant becomes owner; when nobody is left, the group is deleted.
Owners change only through `thread.transfer` or that hand-over.

**This table is the privacy boundary.** In the prototype `canSeeChat` ran in the browser,
which is not a boundary at all. Server-side rule for reads and writes:

```
visible(thread, user) :=
     thread.visibility = 'org'
  or (thread.visibility = 'team' and user is a member of thread.workspace)
  or user is a thread participant
  or (org.license_kind = 'enterprise' and user has org role owner|admin)
```

The enterprise-wide visibility that the prototype granted to every member is narrowed to
org owners and admins; a paid tier is not a reason for every colleague to read private
chats.

### `messages`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | text pk | |
| `thread_id` | text fk -> threads.id | cascade |
| `author_id` | text not null | |
| `author_kind` | text not null | `ActorKind` |
| `body` | text not null | |
| `created_at` | timestamptz not null | |
| `edited_at` | timestamptz null | |
| `anchor_file` | text null | |
| `anchor_line` | integer null | |
| `anchor_side` | text null | `old` or `new` |
| `anchor_sha` | text null | |

The four `anchor_*` columns are all set or all null (check constraint). On the wire:
`anchor?: { filePath, line, side, commitSha }`.

`index (thread_id, created_at)`.

### `thread_contexts`

The chat's attached `files` and `mcps`. Primary key `(thread_id, kind, value)`.

### `chat_configs`

Per-chat agent selection. Primary key `thread_id` (fk, cascade); columns `agent_id`,
`model`, `branch`.

The `draft` field and the split-pane layout stay **client-only**; they are UI state, not
data, and never reach the server.

### `thread_reads`

Unread counts. Primary key `(thread_id, user_id)`; column `last_read_at`.

## Events

Append-only feed powering Overview and Activity. Distinct from the oplog: events are
human-readable narration, ops are machine reconciliation.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | text pk | |
| `workspace_id` | text fk | cascade |
| `actor_id` | text not null | |
| `actor_kind` | text not null | |
| `verb` | text not null | e.g. `task.created`, `file.accepted`, `git.pushed` |
| `text` | text not null | rendered phrase |
| `task_id` | text null | `on delete set null` |
| `file_path` | text null | |
| `payload` | jsonb not null default `'{}'` | |

`index (workspace_id, created_at desc)`.

## Review decisions

A reviewer's decision on a pull request, pinned to the commit reviewed. The latest decision
of each reviewer counts.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | text pk | |
| `workspace_id` | text fk | cascade |
| `pr_id` | text fk -> pull_requests.id null | cascade; new rows always carry it |
| `file_path` | text null | only rows from before phase 12 |
| `commit_sha` | text not null | pins the decision to a revision |
| `decision` | text not null | `ReviewDecisionKind` |
| `actor_id` | text not null | |
| `note` | text null | |

`index (workspace_id, file_path)`, `index (pr_id, actor_id, created_at desc)`.

## Sync oplog

| Column | Type | Notes |
| --- | --- | --- |
| `seq` | bigserial pk | monotonic **per server**, exposed per workspace |
| `workspace_id` | text fk | cascade |
| `entity_type` | text not null | `task`, `message`, `thread`, ... |
| `entity_id` | text not null | |
| `op` | text not null | see the op vocabulary in `api.md` |
| `payload` | jsonb not null | the applied (post-validation) values |
| `actor_id` | text not null | |
| `actor_kind` | text not null | `ActorKind`; the `Op` shape in `api.md` carries it |
| `client_id` | text null | originating device, so it can skip its own echo |
| `idempotency_key` | text null | the op's client-generated `id` |

Constraints: `unique (workspace_id, idempotency_key)`, `index (workspace_id, seq)`. The op's
`at` is stored as `created_at`.

Clients persist `last_seq` per workspace and catch up with `?since=`.

## Agent runs

One row per agent working in a worktree. It is either an agent from the `agents` table or a CLI
(Claude Code, Codex, ...) running in a terminal, which has no `agents` row; at least one of
`agent_id` and `cli` is set.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | text pk | |
| `workspace_id` | text fk | cascade |
| `agent_id` | text fk -> agents.id null | null for a CLI run |
| `cli` | text null | `agentcli` id (`claude`, `codex`, ...) |
| `branch` | text null | |
| `started_by` | text fk -> users.id null | set null on delete |
| `thread_id` | text fk -> threads.id null | |
| `task_id` | text fk -> tasks.id null | |
| `status` | text not null | `AgentRunStatus` |
| `worktree_path` | text null | one git worktree per run |
| `error` | text null | |
| `diffstat` | jsonb null | `[{path, additions, deletions}]`, at most 200 files |
| `last_activity_at` | timestamptz null | |
| `started_at` / `finished_at` | timestamptz null | |

`index (workspace_id, status)`, `index (agent_id)`.

## Summaries

AI status summaries of an agent run, a branch or the whole team.

### `summaries`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | text pk | |
| `workspace_id` | text fk | cascade |
| `scope` | text not null | `SummaryScope` |
| `subject_id` | text not null | run id, branch name or workspace id |
| `headline` | text not null | empty while the row is only marked stale |
| `content` | jsonb not null | `{bullets: [{text, source: {type, id}}]}`, `type` is a `SourceType` |
| `status` | text not null | `SummaryStatus` |
| `input_hash` | text null | |
| `source_seq` | bigint not null default 0 | last oplog `seq` consumed |
| `dirty_at` | timestamptz null | first unconsumed event |
| `model` | text null | |
| `tokens_in` / `tokens_out` | integer not null default 0 | |
| `error` | text null | |
| `generated_at` | timestamptz null | last successful generation |

`unique (workspace_id, scope, subject_id)`, `index (workspace_id, status)`.

### `attention_items`

Things that need a person's attention. Each team regeneration replaces the open set: items that
persist keep their id and `created_at` and take the new reason and severity, new ones are
inserted and the ones no longer present get `resolved_at`.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | text pk | |
| `workspace_id` | text fk | cascade |
| `kind` | text not null | `AttentionKind` |
| `reason` | text not null | |
| `source_type` / `source_id` | text not null | `SourceType` and the id of the entity |
| `severity` | text not null | `Severity` |
| `created_at` | timestamptz not null | |
| `resolved_at` | timestamptz null | |

Partial unique index `(workspace_id, kind, source_type, source_id) where resolved_at is null`.

## Not persisted

Served as DTOs by the desktop `GitService`, read from the real local clone:

- `FileNode` (tree), file contents, `DiffLine[]`, branch lists, working-tree status,
  `GitSync` (upstream, ahead/behind) and `GitBranchRef` (local and remote branch list).

Served by the desktop's terminal service:

- `AgentCli` (a catalog entry plus whether this machine has it installed) and
  `TerminalInfo` (an open terminal session). Terminal input and output are never stored.

The prototype's `fileContents` seed with hardcoded source strings goes away entirely.
