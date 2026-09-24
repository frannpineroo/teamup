# Components end to end (fase 8)

Feature spec for making every desktop view work against the real server, one view at a
time. [`shared/api.md`](../../../shared/api.md) and
[`shared/entities.md`](../../../shared/entities.md) stay normative for wire shapes, the op
vocabulary and the entity model. This document binds what each view must do, in which
order, and how we know it is done.

## Context

The frontend views (`frontend/src/views/`) were written against the in-memory
`MockClient`. Fase 3a shipped the desktop app, but a silent fallback to that mock hid the
fact that the views had never run against the server. When the mock was removed
(2026-09-22) three integration bugs surfaced, each of which left the window black:

- the Wails runtime (`/wails/runtime.js`) was not served, so the bridge shim never loaded;
- the frontend expected `orgMemberships` and `workspaceMemberIds` in the snapshot, which
  are not in `shared/api.md` and the server does not send;
- `payloadOf` unwrapped arrays in bridge events, so `teamup:ops` arrived as a single op.

All three were contract drift between the frontend and the specs. More are expected.

Today the views are mostly read-only. The only writes are creating a task (with invented
filler text), changing its status and assigning it. Team's Pause/Stop/Resume only set a
local, non-persistent override. The server already supports much more: the full task,
checklist, thread and message op vocabulary, plus org members, invitations and agent
creation over REST.

## Goal

After this feature, each view (Tasks, TaskDetail, Team with its chat, Overview, Activity) works
end to end in the desktop app against the server on Postgres: what the user creates or
edits persists, survives an app restart and reaches a second instance live. Empty states
are explicit. No view shows invented data.

## Scope

In scope:

- Fixing every frontend/server/desktop mismatch with the specs found along the way.
- UI for what the server already supports: task and checklist editing, assignment,
  threads and messages, listing members and agents, creating agents, creating and
  accepting invitations.
- Extending the `WorkspaceClient` port (and `shared/api.md`) with the org REST calls the
  Team view needs.

Out of scope:

- New backend capabilities. The only server changes allowed are fixes where the server
  does not match its spec.
- Project view and anything that needs Git: fase 3b.
- Agents: they will be CLIs in an embedded terminal, designed in their own phase. Chat is
  between people only.
- Typing indicators, unread counts, mentions: fase 5.
- Visual redesign. Views keep their layout; they change only where a feature needs UI.

## Rules

- No invented data anywhere: no seeded users, no placeholder task text, no fake presence
  or activity. Tests create what they need with generic ids (`user-1`, `task-1`) inside
  the test.
- The specs in `shared/` win. When the code disagrees with them, the code changes. When
  a spec is wrong or incomplete, it changes in the same corte and the commit says so.
- One corte, one commit, on branch `fase-8-componentes`.

## Cortes

### 8.0 Contract

Compare, field by field, the frontend types (`frontend/src/client/types.ts`,
`frontend/src/domain/types.ts`, `frontend/src/domain/ops.ts`) and the desktop bridge
(`desktop/internal/bridge`, event payloads) against `shared/api.md`,
`shared/entities.md` and the server structs (`server/internal/domain`). Covered: the
snapshot, `Session` (`/me`), every op and its payload, op results, bridge events and
error codes.

Each mismatch is fixed on the side that breaks the spec. The commit message lists every
mismatch found and where it was fixed.

Also in this corte:

- Find out whether server-derived events (`events` table) reach clients live or only
  through the snapshot. Record the answer in the commit message; 8.4 acts on it.
- Test base for the frontend, with no shared fixture: builders that create `Entities`,
  snapshot DTOs and ops with generic ids inside each test.
- A test that feeds a snapshot in the server's wire shape through `fromSnapshot` and then
  applies server-shaped ops with `applyOps`.
- Restore the fase 7.5 render test deleted with the mock: typing in the chat composer does
  not re-render `Sidebar`.

Manual check: the app opens, reaches Live, keeps working after a restart.

### 8.1 Tasks and TaskDetail

Ops: `task.create`, `task.update`, `task.assign`, `task.unassign`, `checklist.add`,
`checklist.update`, `checklist.remove`.

- Creating a task sends only the title the user typed, with status `backlog`. No
  description, no checklist, no default assignee beyond what the user picked.
- TaskDetail edits title and description in place, changes status and branch.
- Checklist: add, check/uncheck, edit text, remove, reorder.
- Assign and unassign people and agents.
- Empty state in Tasks: no tasks yet, with the create action.

Manual check: create a task, edit every field, restart the app and see it unchanged; with
a second app instance open, see each change arrive live.

### 8.2 Team

The org REST endpoints are outside the `WorkspaceClient` port today. This corte adds to
the port, to `BridgeClient` plus the Go bridge, and to `HttpClient`:

- `listMembers(orgId)` -> `GET /v1/orgs/{orgId}/members`
- `listAgents(orgId)` -> `GET /v1/orgs/{orgId}/agents`
- `createAgent(orgId, input)` -> `POST /v1/orgs/{orgId}/agents`
- `createInvitation(orgId, email, role)` -> `POST /v1/orgs/{orgId}/invitations`
- `acceptInvitation(token)` -> `POST /v1/invitations/accept`

`shared/api.md` documents the extended port in the same corte.

UI:

- Members with their role; agents with provider and model.
- ~~Create agent form~~ removed on 2026-09-23 at the user's request: agents will be
  whatever CLI each team runs (Claude Code, Codex, Cursor, Gemini, opencode, ...) in a
  terminal inside the app, designed in a later phase. The port keeps `createAgent`, which
  mirrors the existing server endpoint; after it the client refetches the snapshot.
- Create invitation shows the token the server returns once, to copy and send by hand
  (no email yet).
- The boot screen for a user with no workspace offers "join with an invitation", which
  calls `acceptInvitation`. If accepting grants org membership but not workspace access,
  that gap is left for a later phase (already listed in `docs/PENDIENTES.md`, section 3).
- Pause, Stop and Resume are removed. The agent panel says agent runs arrive in fase 6.

Manual check: create an agent and see it in Team and in the chat agent picker; create an
invitation and see its token.

### 8.3 Chat between teammates

Changed on 2026-09-23 at the user's request: chat is between people in the workspace, not
with an agent. Agents will run as CLIs in a terminal, designed in their own phase; until
then the chat has no agent, model, branch or MCP controls.

Revised the same day after the first manual check: the editor-style Chat view (tabs,
split panes, composer toolbar) read like a coding assistant, not a team chat. Chat now
lives in Team, as a one-to-one conversation with the selected teammate. Group chats wait
for their own design.

Ops: `thread.create` (`kind: chat`, `visibility: private`, `participantIds: [teammate]`,
no `agentId`), `message.create`, `message.update`. The server already accepts a chat
without a chat config and enforces that only participants see it.

- The Chat view is removed: no sidebar entry, chat tabs, Split right, or palette commands
  for new chats or asking an agent.
- In Team, selecting another person shows the conversation with them: the private chat
  thread whose participants are exactly the viewer and that person. Selecting yourself or
  an agent shows no conversation.
- The first message to someone with no conversation yet creates the thread and the
  message in one mutation. Later messages reuse the thread.
- Send messages and edit your own. Blank messages are not sent.
- Booting never creates a chat.
- The right-hand context column stays in the layout but is empty (no thread, no composer,
  no Ask agent / Send) until its content is designed; it may become the project's file
  explorer.

Manual check: with a second account in the workspace, open them in Team, send and edit a
message, restart and see it unchanged. Without a second account: opening the app creates
no chat, Team shows no conversation for yourself, and the right column is empty. The
privacy check stays deferred (`docs/PENDIENTES.md`, section 3).

### 8.4 Overview and Activity

- Show every event the server derives from ops, with the verbs and text the server
  writes (`internal/ops`). If 8.0 found that events do not reach clients live, fix that here
  within what the specs allow.
- Explicit empty states. No invented presence or activity.

Manual check: the actions from 8.1 to 8.3 appear in Activity and Overview.

### 8.5 Cleanup

- Remove prototype leftovers no earlier corte touched: user-facing text that mentions
  "prototype". (`CHAT_MODELS` was deleted in 8.3 with the agent chat controls.)
- Update `docs/ROADMAP.md` (status table, fase 8 row, fase 0 no longer on `MockClient`).

## Testing

Per corte:

- Frontend unit tests (vitest) for the reducers, selectors and actions the corte touches,
  with generic ids created in the test.
- Go tests for any server or desktop change, through the existing suites
  (`storetest`, `internal/api`, `desktop/internal/*`).
- The manual check above, run by the user in the desktop app against Postgres.

No automated end-to-end test: it would need test users created at startup, which the
no-invented-users rule forbids.

## Done when

- Every corte above is committed on `fase-8-componentes`, its tests pass and its manual
  check passed.
- `go test ./...` passes in `server/` (with `TEAMUP_TEST_DB_URL`) and `desktop/`;
  `npx tsc -b` and `npm test` pass in `frontend/`.
- No view shows data the user did not create.
