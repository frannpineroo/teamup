# teamup API and sync protocol (normative)

Base path `/v1`. All bodies are JSON with `camelCase` keys. All timestamps are RFC 3339
UTC strings. Errors use a single shape:

```json
{ "error": { "code": "unauthorized", "message": "human readable" } }
```

Codes: `bad_request`, `unauthorized`, `forbidden`, `not_found`, `conflict`,
`rate_limited`, `internal`, `invalid_code` (400), `name_required` (400).

Authenticated requests carry `Authorization: Bearer <accessToken>`.

## Authentication

There are two ways to sign in: the OAuth broker (GitHub or Google, below) and a one-time
code sent by email (`POST /v1/auth/email/send` and the `email_code` grant). Both end in
`POST /v1/auth/token` and return the same session.

### OAuth broker with PKCE

The desktop app is a public client, so it never holds a provider client secret. The
server is the confidential client and brokers the exchange. PKCE runs between the desktop
and *our* server, which is what makes the loopback redirect safe.

```mermaid
sequenceDiagram
  participant D as Desktop (Wails)
  participant B as System browser
  participant S as teamup server
  participant P as GitHub / Google

  D->>D: verifier = random(64); challenge = S256(verifier)
  D->>D: listen on 127.0.0.1:<ephemeral>
  D->>B: open /v1/auth/{provider}/start?redirect_uri&code_challenge&state
  B->>S: GET start
  S->>S: create login_session (10 min TTL)
  S->>B: 302 to provider authorize (state = login_session.id)
  B->>P: authorize + consent
  P->>S: GET /v1/auth/{provider}/callback?code&state
  S->>P: exchange code (client_secret)
  S->>P: fetch profile + verified email
  S->>S: upsert users + identities
  S->>B: 302 redirect_uri?code=<authCode>&state=<clientState>
  B->>D: loopback receives authCode
  D->>S: POST /v1/auth/token (authorization_code + verifier)
  S->>D: accessToken (15 min) + refreshToken (rotating) + user
  D->>D: store refreshToken in OS keychain
```

Rules:

- `redirect_uri` must match `^http://127\.0\.0\.1:\d+/callback$`. Anything else is a
  `bad_request`. This is the only accepted redirect for the desktop client.
- `state` is echoed verbatim to the desktop and must be compared there.
- The auth code is single use, TTL 60 s, bound to the login session's `code_challenge`.
- Access tokens are JWTs (HS256, `TEAMUP_JWT_SECRET`) with claims
  `sub`, `sid` (device session), `orgs`, `iat`, `exp`. 15 minute lifetime.
- Refresh tokens are opaque 32-byte random values, stored hashed, rotated on every use.
  Presenting a rotated token revokes the session chain and returns `unauthorized`.
- Refresh tokens last 30 days from their last rotation (sliding).
- Identity linking by verified email. On every sign-in, whatever the method: when the
  identity `(provider, provider_user_id)` exists, the user is its owner; otherwise, when a
  user's `email` equals the method's verified email, the identity is added to that user;
  otherwise a new user is created (for `email` this needs `name`, for GitHub and Google the
  name comes from the profile). GitHub always uses the primary verified address from
  `/user/emails`; without one the sign-in fails. A sign-in never changes `users.email`.
- `start` for a provider the server has not configured responds `404 not_found`.

### `GET /v1/auth/methods`

No auth. `{ "methods": ["email", "github", "google"] }`, in that fixed order. `email` is
always present; `github` and `google` only when the server has their client id and secret.

### `POST /v1/auth/email/send`

No auth. `{ "email": "..." }` -> `204`, whether or not a user has that email.

- The email is lowercased and trimmed; it must contain `@` and be at most 254 bytes
  (`400 bad_request`).
- Limits, counted over stored codes: 1 per minute and 5 per hour per email, 20 per hour per
  IP (the `RemoteAddr` host; `X-Forwarded-For` is not trusted). Over a limit: `429
  rate_limited` with a message that says when to retry ("try again in 1 minute", "try again
  in 1 hour"), and nothing is sent.
- Live codes of that email are consumed, and a new one is created: 8 characters of
  Crockford base32 (`0-9 A-Z` without `I L O U`), shown as `ABCD-EFGH`, valid 5 minutes,
  at most 3 attempts. Only `sha256(email + ":" + CODE)` is stored.
- When sending the email fails the code row stays (it counts for the limits) and the
  response is `500 internal`.
- Codes older than 24 hours are deleted on each send.


### `GET /v1/auth/{provider}/start`

Query: `redirect_uri`, `code_challenge`, `code_challenge_method=S256`, `state`.
Responds `302` to the provider. `provider` is `github` or `google`.

### `GET /v1/auth/{provider}/callback`

Provider redirect target. Query: `code`, `state`. Responds `302` to the loopback with
`code` and `state`, or with `error` and `error_description` on failure.

### `POST /v1/auth/token`

```json
{ "grantType": "authorization_code", "code": "...", "codeVerifier": "...",
  "deviceId": "...", "deviceName": "Francisco's MacBook" }
```

```json
{ "grantType": "refresh_token", "refreshToken": "..." }
```

```json
{ "grantType": "email_code", "email": "...", "code": "ABCD-EFGH",
  "deviceId": "...", "deviceName": "...", "name": "..." }
```

`email_code`: the email is normalized as in `send`, and the code ignores case, dashes and
spaces. The newest live code of that email (not consumed, not expired, fewer than 3
attempts) must match; otherwise `400 invalid_code` ("invalid or expired code"), and a
mismatch adds an attempt. When it matches and no user has that email, `name` (trimmed,
1-80 characters) is required: without it the response is `400 name_required` and the code
is neither consumed nor charged an attempt; over 80 characters is `400 bad_request`. For an
existing user `name` is ignored. On success the code is consumed atomically (of two
concurrent redeems one wins, the other gets `invalid_code`) and the `email` identity is
upserted with `provider_user_id` = the email.

All grants return:

```json
{ "accessToken": "...", "tokenType": "Bearer", "expiresIn": 900,
  "refreshToken": "...", "user": { "id": "...", "email": "...", "name": "...",
  "initials": "...", "title": null, "avatarUrl": null } }
```

### `POST /v1/auth/logout`

Body `{ "refreshToken": "..." }`. Revokes the device session. Always `204`.

## Identity and tenancy

### `GET /v1/me`

```json
{ "user": { ... },
  "orgs": [ { "id": "...", "name": "...", "slug": "...", "licenseKind": "standard",
              "role": "owner" } ],
  "workspaces": [ { "id": "...", "orgId": "...", "name": "...", "repoUrl": "...",
                    "defaultBranch": "main", "role": "owner" } ] }
```

### `POST /v1/orgs`

`{ "name": "..." }` -> the org with the caller as `owner`. Slug derived from the name.

### `GET /v1/orgs/{orgId}/members`

`{ "members": [ { "user": {...}, "role": "member" } ] }`. Requires `owner` or `admin` of the
org: a project invitee joins the owner's org and must not see people from other projects.

### `POST /v1/invitations/accept`

`{ "token": "..." }` -> `{ "workspace": { "id", "orgId", "name", "repoUrl", "defaultBranch",
"role" } }`, where `role` is the caller's final role in the workspace.

- Unknown, revoked or declined token: `404 not_found` ("invitation not found"); expired:
  `404 not_found` ("invitation has expired").
- The invitation is bound to its email: a user signed in with another address gets `403
  forbidden`.
- Already accepted by the same user: `200` with the workspace (idempotent); accepted by
  someone else: `409 conflict`.
- Adds the user to the org when missing (role `member`, or `guest` for a `guest`
  invitation; an existing org role is kept) and to the workspace when missing (the
  invitation's role; an existing workspace role is kept). Accepting never lowers a role.

### `GET /v1/invitations/mine`

`{ "invitations": [ { "id", "workspace": { "id", "name" }, "role", "invitedBy": { "id",
"name" }, "createdAt", "expiresAt" } ] }`: invitations to the caller's email that are not
accepted, revoked, declined nor expired, newest first. `invitedBy.name` is `""` when that
user no longer exists.

### `POST /v1/invitations/{id}/accept`

Accepts by id with the same rules and response as `POST /v1/invitations/accept`. The
invitation must be to the caller's email (`403 forbidden` otherwise); unknown, revoked,
declined or expired: `404 not_found`.

### `POST /v1/invitations/{id}/decline`

Sets `declined_at`; `204`. The invitation must be to the caller's email (`403 forbidden`)
and pending: not accepted, revoked, declined nor expired (`404 not_found`).

### `GET /v1/orgs/{orgId}/agents`, `POST /v1/orgs/{orgId}/agents`

Agent CRUD. List and create require `owner` or `admin` of the org.

## Projects

The UI calls a workspace a **project** and never shows the org.

**Personal org.** A user's personal org is the oldest org (by `created_at`) in which they
have role `owner`. When they have none, `POST /v1/workspaces` creates one named after the
user (or the local part of the email when the name is empty), slug derived as in
`POST /v1/orgs`, license `standard`, with the user as `owner`.

**Permissions.** "Project admin" is role `owner` or `admin` in `workspace_memberships`, not
the org role. For every route below with `{id}`: unknown workspace `404 not_found`; caller
not a member `403 forbidden`; a member without the needed role `403 forbidden`.

**Validation.** `name` is trimmed, required, at most 100 bytes. `repoUrl` is trimmed, at most
500 characters; empty means null. `defaultBranch` is trimmed, 1 to 200 characters, no
whitespace, default `main`. Violations are `400 bad_request`. Duplicate names are allowed.

### `POST /v1/workspaces`

`{ "name": "...", "repoUrl": "...", "defaultBranch": "..." }` -> `201` with the workspace in
the `/v1/me` shape (`role: "owner"`). In one transaction: the personal org if missing (and
its owner membership), the workspace, the caller's `owner` workspace membership and the
General channel (`thread-general-<id>`).

### `PATCH /v1/workspaces/{id}`

Any of `name`, `repoUrl`, `defaultBranch`, with the same validation. Requires project admin.
`200` with the workspace in the `/v1/me` shape. It emits no op: other clients see the change
on their next `/v1/me` or snapshot.

### `GET /v1/workspaces/{id}/members`

Requires workspace membership. `{ "members": [ { "user": {...}, "role": "owner" } ] }` with
each member's **workspace** role, ordered by user id. The snapshot carries no memberships.

### `PATCH /v1/workspaces/{id}/members/{userId}`

`{ "role": "admin" }` -> `200 { "user": {...}, "role": "admin" }`. Requires project admin. An
`admin` cannot change an `owner`'s role nor grant `owner` (`403 forbidden`); an owner can do
anything. `userId` not a member: `404 not_found`; invalid role: `400 bad_request`. Demoting
the workspace's last owner: `409 conflict` ("a project needs an owner"). The same rules apply
to the caller's own role. Other connections of the workspace get a `resync` frame.

### `DELETE /v1/workspaces/{id}/members/{userId}`

`userId` equal to the caller is **leaving**, allowed to every member. Another `userId` is
**removing**: requires project admin, and an `admin` cannot remove an `owner` (`403`). The
last owner can neither leave nor be removed: `409 conflict` ("transfer ownership first"),
even when alone (to go, delete the project). `userId` not a member: `404 not_found`.

In one transaction: the person leaves each group of the workspace (one
`thread.participant.remove` op per group, by the caller, with the group owner hand-over
below), their workspace membership is deleted, and when they have no other workspace in the
org their org membership too. Their messages, tasks, assignments and events stay. `204`.
The person's connections get a `revoked` frame and are closed; the rest get the ops and a
`resync` frame.

### `DELETE /v1/workspaces/{id}`

Requires `owner` of the project. Deletes the workspace; tasks, threads, messages, oplog,
events, memberships and invitations go with it by cascade. The org stays. `204`. Every
connection of the workspace gets a `revoked` frame and is closed.

### `POST /v1/workspaces/{id}/invitations`

`{ "email": "...", "role": "member" }` -> `201 { "invitation": {...}, "token": "...",
"emailSent": true }`.
Requires project admin; only a project `owner` invites with role `owner`. `role` defaults to
`member`. `409 conflict` when that person is already a member **of the workspace** (being in
the org does not matter) or a pending, unexpired invitation for that email and workspace
exists (a declined one does not count). An expired pending one is reissued with a new token.
The raw token is returned exactly once and only its hash is stored. Invitations last 7 days.
After saving it, the server emails the invitee who invites them, to which project and with
which role, and that they should sign in with that email; the email carries no token nor
link. When sending fails the invitation stays and `emailSent` is `false`.

### `GET /v1/workspaces/{id}/invitations`

Requires project admin. `{ "invitations": [ { "id", "email", "role", "invitedBy",
"createdAt", "expiresAt", "expired", "declined", "declinedAt" } ] }`: pending ones (neither
accepted nor revoked), expired ones included with `expired: true` and declined ones with
`declined: true`, newest first. Never includes the token hash.

### `DELETE /v1/workspaces/{id}/invitations/{invitationId}`

Requires project admin. Sets `revoked_at`; `204`. `404 not_found` when the invitation does
not exist, belongs to another workspace, or was already accepted, revoked or declined.

## Workspace data

### `GET /v1/workspaces/{id}/snapshot`

The full readable state for a workspace, filtered by the thread visibility rule in
`entities.md`. Returned once on cold start; afterwards clients live on the oplog.

```json
{ "seq": 1042,
  "workspace": {...}, "org": {...},
  "users": [...], "agents": [...],
  "tasks": [...], "taskAssignees": [...], "labels": [...], "taskLabels": [...],
  "checklistItems": [...], "taskFiles": [...],
  "taskChanges": [...], "taskTests": [...], "pullRequests": [...],
  "threads": [...], "threadParticipants": [...], "threadContexts": [...],
  "chatConfigs": [...], "messages": [...], "threadReads": [...],
  "events": [...], "reviewDecisions": [...], "integrations": [...] }
```

`seq` is the oplog high-water mark at snapshot time. A client that applies the snapshot
and then requests `ops?since=seq` misses nothing and double-applies nothing.

### `GET /v1/workspaces/{id}/ops?since={seq}&limit={n}`

`{ "ops": [ Op... ], "seq": 1042, "hasMore": false }`. Catch-up path for a client that
was offline. `limit` defaults to 500, max 2000. Ops are filtered per viewer with the same
thread visibility rule as snapshot; `limit` counts visible ops.

### `POST /v1/workspaces/{id}/mutations`

The single write endpoint. Same op vocabulary as the WS channel, so an offline client can
drain its outbox over plain HTTP. It shares the WebSocket ops limit (100 ops/s, counted per
user and workspace); a batch over the limit is rejected whole with `429 rate_limited`.

```json
{ "clientId": "device-abc",
  "ops": [ { "id": "op-local-1", "op": "task.create", "entityId": "task-x",
             "payload": { "title": "..." } } ] }
```

Response `{ "applied": [ Op... ], "seq": 1043 }` where each applied op carries its server
`seq`. `id` doubles as the idempotency key: replaying the same `id` returns the original
result rather than applying twice.

## Summaries

AI status summaries. Any workspace member can read them. They are generated by the server
when `TEAMUP_LLM_PROVIDER` is set; otherwise `enabled` is `false`.

`Summary` = `{ scope, subjectId, headline, bullets, status, generatedAt, model }`:
`scope` is `agent`, `branch` or `team` (the team subject is the workspace id); `bullets` is
`[{ text, source: { type, id } }]` and is never null; `status` is `fresh`, `stale` or
`failed`; `generatedAt` is RFC 3339 or `null`; `model` is a string or `null`. A summary that
was never generated (marked stale before its first run) has `headline: ""`, `bullets: []`
and `generatedAt: null`.

Agent summaries also include `agentStatus` and `taskId`, read from the persisted `AgentRun`:
`agentStatus` is `queued`, `running`, `paused`, `succeeded`, `failed` or `cancelled` (or `null`
if the run record is missing); `taskId` is the associated task id or `null`. These fields are
included in both the `agents` array and the individual agent-summary endpoint. They describe
the run itself and are independent of the summary's freshness `status`.

### `GET /v1/workspaces/{id}/summaries`

```json
{ "enabled": true,
  "team": Summary | null,
  "attention": [ { "kind": "agent_waiting", "reason": "...", "severity": "high",
                   "source": { "type": "agent_run", "id": "run-1" }, "createdAt": "..." } ],
  "branches": [ Summary ], "agents": [ AgentSummary ] }
```

`AgentSummary` is `Summary` plus `agentStatus` and `taskId` as described above.

`branches` and `agents` list only current subjects: runs that are `running`, `paused` or
`failed`, or finished within 24 h; branches with an open task or PR, or activity within 7 days.
Older summaries stay stored and are still served by the per-key routes.

Si el proyecto no tiene resumen de equipo, leer la lista dispara una sola vez la generación
inicial: el servidor marca desactualizados los sujetos vigentes y el equipo, y los genera (el
equipo, por cascada si hay sujetos). La respuesta no cambia; llegan frames `summary`.

`attention` holds the open items, highest severity first. With summaries off the response is
`{ "enabled": false, "team": null, "attention": [], "branches": [], "agents": [] }`.
`403 forbidden` for a non-member.

### `GET /v1/workspaces/{id}/summaries/team`
### `GET /v1/workspaces/{id}/summaries/branches/{branch}`
### `GET /v1/workspaces/{id}/summaries/agents/{runId}`

One `Summary`. The branch is the rest of the path, so `feat/sync` and `feat%2Fsync` both
address the branch `feat/sync`. `404 not_found` when there is no such summary or summaries
are off.

## Op vocabulary

An op is the unit of both mutation and replication.

```
Op {
  id          string    // client-generated, unique, doubles as idempotency key
  seq         int64?    // assigned by the server
  op          string    // see the table
  entityType  string
  entityId    string
  payload     object
  actorId     string
  actorKind   ActorKind
  clientId    string?
  at          timestamp
}
```

| Op | Entity | Payload |
| --- | --- | --- |
| `task.create` | task | `title`, `description?`, `status?`, `branch?`, `assigneeIds?`, `priority?`, `dueDate?`, `labelIds?` |
| `task.update` | task | any of `title`, `description`, `status`, `progress`, `branch`, `priority`, `dueDate` (`""` clears it) |
| `task.assign` | task | `actorId`, `actorKind` |
| `task.unassign` | task | `actorId` |
| `task.file.add` / `task.file.remove` | task | `filePath` |
| `task.label.add` / `task.label.remove` | task | `labelId` |
| `checklist.add` | checklistItem | `taskId`, `text`, `position?` |
| `checklist.update` | checklistItem | `text?`, `done?`, `position?` |
| `checklist.remove` | checklistItem | none |
| `label.create` | label | `name`, `color?` (defaults to the next `LabelColor`) |
| `label.update` | label | `name?`, `color?` (project admin only) |
| `label.delete` | label | none (project admin only; removes it from every task) |
| `thread.create` | thread | `kind`, `subjectId?`, `title?`, `visibility`, `participantIds?`, `agentId?`, `model?`, `branch?` (the last three create the chat config of a `chat` thread) |
| `thread.update` | thread | `title?`, `visibility?` |
| `thread.participant.add` | thread | `actorId`, `actorKind` |
| `thread.participant.remove` | thread | `actorId` (the server adds `newOwnerId?`, `deleted?`) |
| `thread.transfer` | thread | `actorId` (the new owner) |
| `thread.delete` | thread | none (the server adds `participantIds`) |
| `thread.context.add` / `.remove` | thread | `kind`, `value` |
| `thread.config.update` | thread | `agentId?`, `model?`, `branch?` |
| `thread.read` | thread | `lastReadAt` |
| `message.create` | message | `threadId`, `body`, `authorKind?` (defaults to the op's `actorKind`), `anchor?` (`filePath`, `line`, `side`, `commitSha`) |
| `message.update` | message | `body` (only the message's author) |
| `pr.create` | pullRequest | `taskId`, `title`, `branch`, `base`, `headSha`, `draft?` |
| `pr.update` | pullRequest | `title?`, `state?` |
| `review.decide` | reviewDecision | `prId`, `commitSha`, `decision`, `note?` |
| `agent.run.start` | agentRun | `agentId?` or `cli?` (one is required), `taskId?` (must exist in the workspace), `threadId?`, `branch?`. `startedBy` is the op's actor |
| `agent.run.update` | agentRun | `status`, `error?`, `diffstat?` (`[{path, additions, deletions}]`, first 200 kept), `patch?` (oplog only, never stored on the run). The run must belong to the workspace; every update sets `lastActivityAt` |
| `git.push` | branch | `branch`, `headSha`, `commits`, `forced?`, `newBranch?` (phase 6c; sent by the desktop for each push read from the clone's reflog) |

Server-side validation for every op: the actor must be a workspace member, the target must
belong to the workspace, and thread ops must pass the visibility rule. `message.update` is
also refused (`forbidden`) unless the actor wrote the message. `event` rows are
derived by the server from ops; clients never write events directly.
`git.push` requires `actorKind: user`, `branch` equal to `entityId`, a 40-character
lowercase hex `headSha` and `commits >= 0`; otherwise `invalid`. It moves the `head_sha` of
the branch's open or draft pull request, and derives a `git.pushed` event, linked to a task
when exactly one task has that `branch`.

Task and label rules (R2):

- `priority` is a `TaskPriority` (defaults to `none`); `dueDate` is `YYYY-MM-DD`, and `""`
  in `task.update` clears it. Anything else is `invalid`. Neither derives an event.
- Label names are trimmed, 1-40 characters and unique per project ignoring case; a new
  label without `color` takes the next `LabelColor` by how many labels the project has.
  A taken name, a bad color or an `entityId` already in use is `invalid`.
- `label.update` and `label.delete` need a project admin (`forbidden` otherwise).
  `label.delete` removes the label from every task.
- `task.label.add` needs a label of this project the task does not have yet, and
  `task.label.remove` one it has (`invalid` otherwise); `task.create` `labelIds` follow the
  same rule.

Pull request rules (fase 12):

- `pr.create` needs `actorKind: user`; `title` trimmed, 1-200 characters; `branch` and
  `base` non-empty and different; `headSha` 40-character lowercase hex; `taskId` of a task
  of this project that has no `open`/`draft` PR; an `entityId` not in use (all `invalid`).
  `number` is the highest of the project + 1, computed by server and clients the same way as
  the task `seq`. State is `open`, or `draft` with `draft: true`. Derives `pr.opened`
  (linked to the task).
- `pr.update` changes `title` and/or `state` of an `open`/`draft` PR (a `merged` or `closed`
  PR is `invalid`). Renaming and moving between `open`, `draft` and `closed` need the PR's
  author or a project admin (`forbidden`); `merged` may be reported by any member, which is
  what merge detection sends. Any other state is `invalid`. Moving to `merged` or `closed`
  derives `pr.merged` / `pr.closed`.
- `review.decide` needs an `open` PR (`invalid` on a draft or a finished one) and an actor
  who is not the PR's author (`forbidden`); `commitSha` is 40-character hex; `rejected`
  needs a non-blank `note` (trimmed). Derives `pr.reviewed`. The latest decision of each
  reviewer counts; `file.reviewed` is no longer derived.
- `message.create` `anchor` needs `filePath`, `line >= 1`, `side` `old`|`new` and a 40-hex
  `commitSha`, and only on a `task` thread whose task has a PR (`invalid` otherwise).
- Cross-entity effects travel as ordinary ops in the same batch, not as side effects of
  one op: `task.update` to `review`/`completed`, the `message.create` that carries the
  decision, and the `thread.create` of the task thread (`thread-task-<taskId>`). Merge
  detection uses the fixed op ids `pr-merged-<prId>` (the `pr.update`) and
  `pr-merged-<prId>-task` (the `task.update`), so a second desktop's batch is an
  idempotent replay.

Thread membership rules (fase 5):

- `thread.create` `participantIds` and `thread.participant.add` `actorId` must be members
  of the workspace, and only people (`actorKind: user`) join a conversation; otherwise
  `invalid`.
- `thread.participant.add` / `.remove` on a `project` thread or on a one-to-one chat (a
  `chat` thread without a title) are `invalid`: the workspace channel has no member list
  and a one-to-one chat never becomes a group.
- `thread.participant.remove` of someone else requires the actor to have role `owner` in
  that thread (`forbidden` otherwise). Removing yourself (leaving) is always allowed.
- `thread.participant.add` always adds as `watcher`; adding someone who is already a
  participant changes nothing (an owner is never demoted, nobody is promoted).
- When `thread.participant.remove` takes out the group's only owner and others remain, the
  oldest remaining participant (by `created_at`, then id) becomes owner in the same op; the
  server records it as `newOwnerId` in the payload. When nobody remains the group is
  deleted in the same op and the payload says `deleted: true`.
- `thread.transfer` and `thread.delete` only apply to groups (`invalid` on General,
  one-to-one chats and task/file/member threads) and require the actor to be the group's
  `owner` (`forbidden` otherwise). `thread.transfer` needs `actorId` to be another
  participant (`invalid` otherwise): that participant becomes `owner` and the actor
  `watcher`. It derives no event: a private group's name must not reach outsiders.
  `thread.delete` deletes the thread and everything in it; the server records the
  participants at that moment as `participantIds`.
- `thread.update` cannot give a title to a one-to-one chat, and a group's title cannot be
  blank: both `invalid`. Titles are trimmed.

Conflict policy is last-write-wins per field, resolved by server `seq`. `message.create`
is append-only and therefore conflict-free.

## WebSocket channel

`GET /v1/workspaces/{id}/stream?accessToken=<jwt>` upgraded to WebSocket. The token goes
in the query string because browsers cannot set headers on WS handshakes; it is short
lived and the connection is TLS in production. A handshake that carries an `Origin` header
must come from the server's own origin or one listed in `TEAMUP_CORS_ORIGINS`; any other is
refused with 403. Native clients send no `Origin` and are unaffected.

Client to server:

```json
{ "type": "hello", "clientId": "device-abc", "lastSeq": 1042 }
{ "type": "mutate", "ops": [ Op... ] }
{ "type": "presence", "state": "working", "activity": "Editing payment.service.ts",
  "currentTaskId": "task-x", "filePath": "src/...", "progress": null,
  "worktrees": [ { "name": "login", "branch": "task-42-login", "taskId": "task-x", "working": true, "waiting": false } ] }
{ "type": "typing", "threadId": "thread-x" }
{ "type": "ping" }
```

Server to client:

```json
{ "type": "welcome", "seq": 1042, "presence": [ Presence... ], "missed": false,
  "features": { "summaries": true, "summarySendCode": false } }
{ "type": "summary", "scope": "branch", "subjectId": "feat/sync", "status": "fresh",
  "generatedAt": "2026-11-19T10:00:00Z" }
{ "type": "ops", "ops": [ Op... ], "seq": 1050 }
{ "type": "ack", "opIds": ["op-local-1"], "seq": 1051 }
{ "type": "presence", "entries": [ Presence... ] }
{ "type": "typing", "threadId": "thread-x", "actorId": "user-1" }
{ "type": "error", "code": "forbidden", "message": "...", "opIds": ["op-local-2"] }
{ "type": "pong" }
{ "type": "resync" }
{ "type": "revoked" }
```

Rules:

- On `hello`, if `lastSeq` is behind the workspace head the server replies `welcome` with
  `missed: true` and streams the gap as `ops` frames before any live traffic. If the gap
  exceeds the retention window it sets `resync: true` and the client refetches the
  snapshot.
- `welcome.features` says which optional server features are on: `summaries` (the summaries
  endpoints return data) and `summarySendCode` (the server sends code excerpts to the model).
- `summary` is sent to every member when a summary is saved with other content or another
  status, and when it is marked `stale` (`generatedAt` is the last generation, or `null`).
  It carries no content: the client refetches `GET /summaries`.
- `worktrees` lists the sender's worktrees on their device, so teammates only see those of whoever
  is connected. `working` means an agent runs in it, `waiting` (false when absent) that its agents wait for input and none is working, and one person can be working on several
  tasks at once; `currentTaskId` stays for older clients. The server keeps up to 20 well-formed
  entries, with `name`, `branch` and `taskId` cut to 200 bytes, and drops the rest.
- Presence heartbeat every 5 s; entries expire 15 s after `updatedAt`. Presence is never
  written to the oplog or Postgres.
- The server echoes ops to every subscriber including the originator; clients skip their
  own by matching `clientId`, and use the `seq` to replace the optimistic entry.
- Ping/pong every 20 s. A connection with no pong for 60 s is closed.
- Catch-up and live `ops` frames are filtered with the same thread visibility rule as
  snapshot: thread and message ops reach only viewers who can see the thread. The one
  exception is a `thread.participant.remove` op, which also reaches the person it removes, so
  their device can drop the thread, and a `thread.delete` op, which reaches the people in its
  `participantIds` (the thread no longer exists to check). Task,
  checklist, review, `pr`, `agent.run` and `git.push` ops are visible to every workspace member.
- `resync` means something outside the oplog changed (a membership): the client refetches
  the snapshot. `revoked` means the user's access to this workspace ended (removed, or the
  workspace was deleted): the server closes the socket and the client must not reconnect.
- Rate limit: 100 ops/s and 20 presence frames/s per connection (`typing` counts as a
  presence frame). A `mutate` over the limit is rejected whole, nothing applied, with an
  `error` frame of code `rate_limited`.

## Local-first client contract

The frontend never calls HTTP or WS directly. It talks to a `WorkspaceClient` port whose only
implementation is the desktop bridge (teamup has no web version of the workspace). There is
no in-memory mock: without the bridge the frontend fails to start instead of showing
made-up data.

| Implementation | Used by | Backing |
| --- | --- | --- |
| `BridgeClient` | Wails desktop | Go bindings -> SQLite + `SyncService` |

The port:

```ts
interface WorkspaceClient {
  session(): Promise<Session | null>
  authMethods(): Promise<AuthMethod[]>            // 'email' | 'github' | 'google'
  signIn(provider: 'github' | 'google'): Promise<Session>
  emailSend(email: string): Promise<void>
  emailVerify(email: string, code: string, name?: string): Promise<Session>
  cancelSignIn(): Promise<void>                   // the signIn in flight fails with cancelled
  signedOutReason(): Promise<{ reason: 'expired' | 'none'; email: string | null }>
  onAuthExpired(cb: () => void): () => void       // bridge event auth:expired
  signOut(): Promise<void>
  snapshot(workspaceId: string): Promise<Snapshot>
  mutate(ops: LocalOp[]): Promise<void>
  subscribe(handlers: {
    onOps(ops: Op[]): void
    onPresence(entries: Presence[]): void
    onTyping(threadId: string, actorId: string): void
    onStatus(status: ConnectionStatus): void
    onRevoked?(): void // access ended; the stream does not reconnect
  }): () => void
  publishPresence(p: PresenceInput): void
  git: GitPort
  terminal: TerminalPort
  // org administration: REST calls, not ops
  listMembers(orgId: string): Promise<{ user: User; role: OrgRole }[]>
  listAgents(orgId: string): Promise<Agent[]>
  createAgent(orgId: string, input: AgentInput): Promise<Agent>
  // projects: REST calls on /v1/workspaces, not ops
  createWorkspace(input: WorkspaceInput): Promise<SessionWorkspace>
  updateWorkspace(workspaceId: string, patch: Partial<WorkspaceInput>): Promise<SessionWorkspace>
  deleteWorkspace(workspaceId: string): Promise<void>
  updateMember(workspaceId: string, userId: string, role: OrgRole): Promise<{ user: User; role: OrgRole }>
  removeMember(workspaceId: string, userId: string): Promise<void> // the caller's own id is leaving
  listWorkspaceMembers(workspaceId: string): Promise<{ user: User; role: OrgRole }[]>
  createInvitation(workspaceId: string, email: string, role: OrgRole): Promise<{ invitation: Invitation; token: string; emailSent: boolean }>
  listInvitations(workspaceId: string): Promise<PendingInvitation[]>
  revokeInvitation(workspaceId: string, invitationId: string): Promise<void>
  acceptInvitation(token: string): Promise<{ workspace: SessionWorkspace }>
  listMyInvitations(): Promise<MyInvitation[]>
  acceptInvitationById(id: string): Promise<{ workspace: SessionWorkspace }>
  declineInvitation(id: string): Promise<void>
  projects: ProjectPort
  editors: EditorPort
}

type WorkspaceInput = { name: string; repoUrl?: string | null; defaultBranch?: string }

// Desktop only: this device's clones, for Home. Nothing here reaches the server.
interface ProjectPort {
  recent(): Promise<{ workspaceId: string; localPath: string; displayPath: string;
                      lastOpenedAt: string | null; missing: boolean }[]> // device_workspaces, most recent first
  inspectFolder(path: string): Promise<FolderInfo>  // root and origin of the clone that contains path
  cloneTo(url: string, parentDir: string): Promise<FolderInfo> // clone without an open project
  link(workspaceId: string, path: string): Promise<WorkspaceFolder> // that project, open or not
  close(): Promise<void>                            // no open project: git calls answer not_linked
}

// Desktop only: installed editors, in this order: Visual Studio Code, then Cursor.
type Editor = { id: 'vscode' | 'cursor'; name: string; installed: boolean }
interface EditorPort {
  list(): Promise<Editor[]>
  // Opens the selected worktree folder and its repo-relative file with the editor.
  open(editor: string, path: string): Promise<void>
}

// matches: ids of the session's workspaces whose repoUrl is the same repository as origin,
// compared as lowercase host/path (ssh, https and scp-like spellings are equal).
type FolderInfo = { root: string; remoteUrl: string; matches: string[] }
```

Editors are desktop only. Installation is detected with Launch Services (`open -Ra`),
independently of optional editor CLIs on `PATH`. Opening uses `open -a` with the selected
worktree folder and the absolute file path as separate arguments. `editors.open` rejects
an unknown editor or an absolute/path escaping the selected worktree with `bad_request`,
and an unavailable editor with `editor_missing`. Without a linked repository it returns
`not_linked`. Settings stores the preference locally as `teamup.editor`; an installed
preference wins, otherwise the first installed editor is used, or none if neither is installed.

Git is desktop only: the desktop reads the device's own clone.

```ts
type WorkspaceFolder = { path: string; state: 'none' | 'linked' | 'missing'; branch: string }
type GitChange = { path: string; kind: 'modified' | 'added' | 'deleted' }
type PrFile = { path: string; kind: 'modified' | 'added' | 'deleted'; additions: number | null; deletions: number | null } // null counts: binary
type PrCompare = { mergeBase: string; headSha: string; files: PrFile[] }
type GitSync = { upstream: string; ahead: number; behind: number; detached: boolean; hasRemote: boolean }
type GitBranchRef = { name: string; remote: boolean; current: boolean }

interface GitPort {
  // Tracked and untracked files in the selected worktree, respecting .gitignore;
  // excludes deleted paths and duplicates, capped at 20,000 paths.
  listFiles(): Promise<{ files: string[]; truncated: boolean }>
  tree(ref?: string): Promise<FileNode>
  file(path: string, ref?: string): Promise<GitFile>
  diff(path: string, from?: string, to?: string): Promise<DiffLine[]>
  status(): Promise<{ staged: string[]; unstaged: string[]; untracked: string[]; changes: GitChange[] }>
  branches(): Promise<string[]>
  head(): Promise<string>
  folder(): Promise<WorkspaceFolder>           // the active workspace's link on this device
  pickFolder(): Promise<string>                // system dialog; '' when cancelled
  link(path: string): Promise<WorkspaceFolder> // any folder inside a clone links its root
  clone(url: string, parentDir: string): Promise<WorkspaceFolder> // system git, no prompts
  sync(): Promise<GitSync>                         // upstream and ahead/behind of the checked-out branch
  fetch(): Promise<void>                           // git fetch --prune origin
  allBranches(): Promise<GitBranchRef[]>           // local branches, then origin's without a local twin
  checkout(name: string): Promise<WorkspaceFolder> // local, or origin/<x> creating the tracking x
  createBranch(name: string): Promise<WorkspaceFolder>
  pull(): Promise<void>                            // fast-forward only
  commit(paths: string[], message: string): Promise<void> // only these paths
  push(): Promise<void>                            // publishes with -u origin when there is no upstream
  compare(base: string, branch: string): Promise<PrCompare> // origin/<branch> vs its merge base with origin/<base>; no fetch
  defaultBase(): Promise<string>                   // origin/HEAD, else main, else master, else ''
  isMerged(headSha: string, base: string): Promise<boolean> // headSha already in origin/<base>
}
```

The link lives in the local `device_workspaces` table and never reaches the server. The
bridge answers Git calls for the workspace whose snapshot the frontend loaded last. Bridge
error codes: `not_linked` (no folder, or it is missing), `not_a_repo`, `git_missing`,
`destination_exists`, `clone_failed` (message is git's), `bad_request`, `not_found`,
`branch_not_pushed` (no `origin/<branch>`), `unknown_ref` (no `origin/<base>`).

Writes run the system `git` in the linked clone, like clone: the user's credentials,
hooks, commit signing and identity apply, and git never prompts (a missing credential is an
error, not a hang). Pull only fast-forwards; when the branch and its upstream have diverged
it changes nothing and fails with `diverged`, to be resolved in the terminal. Push without
an upstream publishes the branch with `-u origin <branch>`. Commit takes exactly the given
paths, even when other changes are staged, and runs the repository's hooks. Write error
codes: `diverged`, `push_rejected`, `nothing_to_commit`, `invalid_branch`, `no_upstream`
(no `origin`, no upstream to pull from, or a detached HEAD), `git_failed` (message is
git's: a failing hook, authentication, changes a checkout would overwrite), and
`bad_request` for an empty commit message or a path outside the clone.

The embedded terminal is desktop only too:

```ts
type AgentCli = { id: string; name: string; installed: boolean; installCommand: string }
type AgentClis = { clis: AgentCli[]; failed: boolean }
type TerminalInfo = { id: string; cli: string; title: string; active: boolean; taskId?: string }

interface TerminalPort {
  supported(): Promise<boolean>                  // false on Windows
  clis(refresh?: boolean): Promise<AgentClis>    // detected once per app run; refresh detects again
  open(workspaceId: string, cli: string, cols: number, rows: number, task?: { id: string; seq: number; prompt?: string }): Promise<TerminalInfo>
  write(id: string, data: string): void
  resize(id: string, cols: number, rows: number): void
  close(id: string): Promise<void>
  list(): Promise<TerminalInfo[]>                // active: a program other than the shell runs
  onData(id: string, cb: (data: Uint8Array) => void): () => void
  onExit(id: string, cb: (code: number) => void): () => void
}
```

Sessions are local to the device and never go through the server or the oplog. `cli` is an
id from the desktop's catalog (`claude`, `codex`, `cursor`, `gemini`, `opencode`) or `''`
for a plain shell. The shell starts in the active workspace's linked clone, or in the home
folder when there is none. For an installed CLI the desktop types its binary and Enter; for
one that is not installed it types the install command without Enter, so nothing is
installed unless the person runs it. Output arrives as the Wails events `terminal:data`
`{ id, data }` (base64) and `terminal:exit` `{ id, code }`. Bridge error codes:
`terminal_failed`, `terminal_unsupported`.

A tab carries `worktree`, the folder of the worktree it runs in (absent without a clone; also
in `list()`). `open` takes it as an optional last argument: omitted is the clone itself, and a
folder that is not one of the clone's worktrees is refused with `bad_request`. The worktree
selected in the Desk sidebar is the git context: every `git` call reads it, whether it has
tabs or not.

A tab opened with a task carries its `taskId` (also in `list()`) and is titled
`#<seq> · <CLI>` (`#<seq>` for a plain shell). While such a tab is alive, the desktop
publishes presence `working` with that `currentTaskId` and `activity`
`Working on #<seq> with <CLI>` (`Working on #<seq>` for a shell). When a tab ends, the
desktop reads the clone's reflog for new pushes (see `git.push`).

With a `prompt`, the desktop writes it to `<UserConfigDir>/teamup/context/<taskId>-<random>.md`, one per tab,
(folder `0700`, file `0600`, deleted when the tab ends; `taskId` must match
`[A-Za-z0-9_-]+`) and starts an installed CLI with `"$(cat '<path>')"` as its initial
prompt (`-i` for Gemini CLI, `--prompt` for opencode, a positional argument otherwise). For a
CLI that is not installed, or a plain shell, the tab shows `Task context: <path>` instead.
If the file cannot be written the CLI starts without a prompt and the tab says so. A prompt
starting with `-` is stored with a leading space, so it never reads as an option. Files left
by a quit or a crash are deleted when the app starts and when it shuts down.

The org calls map one to one to `GET /v1/orgs/{orgId}/members` and `GET`/`POST
/v1/orgs/{orgId}/agents`. Project calls map to the `/v1/workspaces` routes and the
`/v1/invitations` routes; createWorkspace, updateWorkspace, acceptInvitation and
acceptInvitationById refresh the cached `/v1/me`.

Sign-in in the desktop: `emailVerify` and `signIn` store the refresh token in the keychain
and cache `/v1/me`. The desktop remembers the last signed-in email locally; when the
session is rejected (on start, or when a sync loop's refresh gets `unauthorized`)
`signedOutReason` answers `expired` with that email, and after `signOut` it answers `none`.
A rejected refresh in a sync loop stops every loop and emits the Wails event
`auth:expired`. Bridge error codes `invalid_code`, `name_required` and `rate_limited` reach
the frontend unchanged; a cancelled `signIn` fails with `cancelled`. Agents are not op-driven, so after `createAgent` the client
refetches the snapshot; in the desktop the bridge does it and emits `teamup:status` with
`resync: true`.

In the desktop the read path is local SQLite first, so the UI paints before the network
responds. Writes go to an outbox, are applied optimistically, and are drained by
`SyncService` with retry and backoff.

Desktop project context: `worktrees.select(workspaceId, path)` selects Git context per project; each project keeps its own selected worktree. `projects.close(workspaceId)` stops only that workspace. `terminal.open(workspaceId, cli, cols, rows, task?, worktree?)`: a terminal belongs to the workspace it was opened in; an empty workspace opens in Home, regardless of the Git context. Terminal exit scans pushes for that workspace.

Terminal events (desktop): `terminal:state` `{id, state}` reports `working`, `waiting`, or `''` when no agent is in the foreground, only on changes. `terminal:waiting` `{id, cli}` signals completion of an armed turn or a bell; its `terminal:state` waiting event precedes it. The frontend does not infer agent state from the CLI selected at tab creation.

`agentSessions.list(): Promise<AgentSession[]>` is desktop only. It indexes local Claude Code and Codex JSONL files in `~/.claude/projects` and `~/.codex/sessions` without modifying them or sending their content to the server. Sessions carry id, agent, dir, dirExists, firstPrompt, lastReply, messages, subagents, model and ISO startedAt/updatedAt/modifiedAt dates, ordered by updatedAt descending.

`terminal.resume(workspaceId, agent, sessionId, dir, cols, rows)` opens a resumed agent in the explicit workspace. Errors: `bad_session` for an unknown agent or invalid id, `cli_missing`, `session_folder_missing` for Claude Code, and the terminal open errors. Codex with a missing folder falls back to that workspace's clone or Home, showing `Folder <dir> no longer exists · Resumed in <newDir>` before PTY output. `projects.forDir(dir)` resolves linked clones, all Git worktrees (including loose ones), and deleted `<clone>.worktrees/` folders to workspace ids, or `''`. `agentSessions.modified(agent, sessionId)` returns a fresh filesystem modification date as ISO, not the cached index date.
