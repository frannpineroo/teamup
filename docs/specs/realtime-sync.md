# Real-time sync

Feature spec for the server half of the sync protocol in [`shared/api.md`](../../shared/api.md)
and [`shared/entities.md`](../../shared/entities.md). Those two files stay normative for
shapes, frames and the op vocabulary. This document binds **how** the Go server implements
them, what is in scope, and how we know it is done.

Implementation plan (cortes SDD): [`docs/plans/2026-09-15-realtime-sync.md`](../plans/2026-09-15-realtime-sync.md).

## Context

The store already persists snapshots and an oplog. The browser `HttpClient` already speaks
snapshot, mutations and WebSocket. Nothing on the server exposes that surface, so the
desktop (fase 3), live collab (fase 5) and agents (fase 6) have nothing to talk to.

After this feature a second client can connect, catch up, mutate, and see another client's
writes without polling.

## Current state

Exists:

- `store.Store`: `Snapshot`, `ListOps`, `HeadSeq`, `OldestSeq`, `Apply`
- `store.Tx`: `AppendOp`, `OpByID`, entity CRUD, `PutAgentRun`
- `domain.Op` / `AllOpKinds` (22 kinds) and `domain.Presence`
- Postgres `oplog` (migration `00005`), memstore equivalent
- JWT Bearer auth, `ViewerFor`, `CanSeeThread`
- Frontend port: `HttpClient` already uses `/snapshot`, `/mutations`, `/stream`

Missing:

- HTTP routes `/v1/workspaces/{id}/{snapshot,ops,mutations,stream}`
- `server/internal/ops` (no code maps `OpKind` → `Tx` writes)
- WebSocket hub, query-string JWT, rate limits, event derivation on the server
- Seed writes entities and events but never `AppendOp` (snapshot `seq` is 0 after seed)

## Depends on

- Fase 1: store, oplog, snapshot visibility
- Fase 2: JWT, workspace membership

## Unblocks

- Fase 3 (`SyncService` against snapshot / ops / mutations / stream)
- Fase 5 (typing UI, unread, mentions on this transport)
- Fase 6 (`agent.run.*` events on the same oplog/WS)

## Scope

**In:**

- `internal/ops.ApplyBatch`: validate, authorize, mutate, derive events, idempotency
- Full `AllOpKinds` vocabulary, including `agent.run.*` persistence with no runner
- `GET snapshot`, `GET ops`, `POST mutations`
- WebSocket `/stream`: hello/welcome, ops, ack, presence, typing, ping/pong, error
- Per-connection rate limits (100 ops/s, 20 presence/s)
- `http.Server` timeouts that do not kill long-lived WS
- Ops catch-up and live broadcast **filtered by the same thread visibility rule as snapshot**
- `welcome.resync` path, tested by injecting `OldestSeq`; no oplog trimming

**Out:**

- Frontend apply-optimista, skip-echo por `clientId`, cablear/probar `HttpClient`
- Recorte real del oplog / ventana de retención en producción
- Git por HTTP (el cliente lo llama; `api.md` no lo define)
- UI de typing, no leídos, menciones (fase 5)
- Runner de agentes, worktrees (fase 6)
- Desktop `SyncService` (fase 3)
- OAuth e2e, invitaciones por email (endurecimiento)

## Specs relevantes

Do not copy protocol tables here. Implement:

- `shared/api.md` — Workspace data (`snapshot`, `ops`, `mutations`)
- `shared/api.md` — Op vocabulary (validation rules, LWW, `message.create` append-only)
- `shared/api.md` — WebSocket channel (frames, hello/catch-up/resync, presence TTL, ping, rate limits)
- `shared/entities.md` — Sync oplog, Presence (ephemeral), Events vs oplog, `CanSeeThread`

### Amendment to `shared/api.md` (same PR as the code)

`api.md` does not say whether `GET ops` and WS `ops` frames are per-viewer. Snapshot is.
Without a filter, a private `message.create` would leak to every workspace subscriber.

Add one rule under Workspace data / WebSocket: catch-up and live ops are filtered with the
same thread visibility rule as snapshot. Task / checklist / review / `agent.run` ops are
visible to every workspace member. This spec is void if that sentence does not land in
`api.md` in the same change.

## Architecture

```
POST /mutations  ─┐
WS mutate        ─┼─► ops.ApplyBatch ─► store.Apply(Tx)
                  └─► hub.Broadcast (after commit)

GET snapshot     ──► store.Snapshot (already filtered)
GET ops          ──► ListOps, then per-viewer filter
WS hello         ──► hub: catch-up via ListOps/OldestSeq, then subscribe
WS presence/typing ─► hub memory only
```

One write path. HTTP mutations must appear on other clients' sockets. `ApplyBatch` does not
know about WebSocket; the API/hub layer notifies after a successful commit.

### `ApplyBatch`

```go
func ApplyBatch(ctx context.Context, st store.Store, workspaceID, actorID string, actorKind domain.ActorKind, clientID string, ops []domain.Op) (applied []domain.Op, headSeq int64, err error)
```

- `actorID` / `actorKind` come from the authenticated principal (JWT), never from the op body.
- `clientID` is the request's `clientId` (HTTP body or WS `hello`/`mutate` context). Written onto each new op.
- `entityType` is `op.Op.EntityType()`. A client-supplied value is ignored.
- Actor must be a workspace member. Missing workspace → not found. Not a member → forbidden.
- Target entities must belong to the workspace. Thread/message ops must pass `CanSeeThread`.
- `id` is required and is the idempotency key (`OpByID` / `unique (workspace_id, idempotency_key)`).
- One `store.Apply` per batch: all new ops commit or none do.

Idempotency in a batch:

- Every op id already in the oplog → return those original ops and current head seq (HTTP 200).
- Mix of known ids and new ops → skip re-apply of known ids, apply the new ones in the same Tx.
- Any **new** op fails validation → the Tx rolls back (known ids from previous requests stay). HTTP/WS error, nothing new applied.

Conflict policy: last-write-wins per field, ordered by server `seq`. `message.create` is append-only.

`agent.run.start` / `agent.run.update`: persist via `PutAgentRun`. No process, no worktree, no model call.

### Events

Clients never POST events. The server appends them inside the same Tx as the op.

Mirror [`frontend/src/domain/apply.ts`](../../frontend/src/domain/apply.ts) `deriveEvent`:

| Op | Verb | When |
| --- | --- | --- |
| `task.create` | `task.create` | always |
| `task.update` | `task.update` | status or title change only |
| `task.assign` | `task.assign` | always |
| `review.decide` | `file.reviewed` | always |
| `agent.run.start` | `agent.run.start` | always; `actorId` is the agent |
| everything else | — | no event |

Conversation ops (`message.*`, `thread.*`) stay off the activity feed.

### HTTP

Auth: existing Bearer middleware. Extra: 401 missing/invalid token; 404 unknown workspace; 403 authenticated but not a workspace member.

| Method | Path | Behavior |
| --- | --- | --- |
| `GET` | `/v1/workspaces/{id}/snapshot` | `store.Snapshot` |
| `GET` | `/v1/workspaces/{id}/ops?since=&limit=` | catch-up, viewer-filtered; `limit` default 500, max 2000 |
| `POST` | `/v1/workspaces/{id}/mutations` | `{ clientId, ops }` → `{ applied, seq }` |

Walk the raw oplog until `limit` **visible** ops or exhaustion, then set `hasMore`. Do not page the raw log and filter afterwards (empty page + `hasMore: true` would stall clients).

Error codes: existing closed set (`bad_request`, `unauthorized`, `forbidden`, `not_found`, `conflict`, `rate_limited`, `internal`). Validation failures on ops are `bad_request` or `forbidden` as appropriate, not `internal`.

### WebSocket hub

`GET /v1/workspaces/{id}/stream?accessToken=<jwt>`

- Library: `github.com/coder/websocket` (already in the desktop module).
- Auth is the query param (browsers cannot set WS headers). Reuse `TokenIssuer.Verify`. Do not log the query string (requestLog already strips it).
- One `Hub`, one `Room` per `workspaceID`. Each connection: `userID`, `clientId`, `lastSeq`, rate-limit buckets.
- Frames: exactly the client→server and server→client set in `api.md`.
- After `hello`: if `lastSeq >= OldestSeq` and behind `HeadSeq`, `welcome` with `missed: true`, then `ops` frames for the visible gap, then live traffic. If `lastSeq < OldestSeq`, `welcome` with `resync: true` and no gap replay.
- Runtime `OldestSeq` stays 0 (no trim). Resync is covered by tests that inject a fake low-water mark.
- Echo ops to every **authorized** subscriber including the originator. The client spec says skip-by-`clientId`; this server still echoes. Frontend skip is out of scope.
- Presence: in-memory map on the room, heartbeat 5s, expire 15s after `updatedAt`. Never oplog, never Postgres. `TEAMUP_SEED_PRESENCE` may fill the map on memstore boot; not required to ship.
- Typing: fan-out `{ type, threadId, actorId }`. No persist, no UI.
- Ping every 20s; no pong for 60s → close.
- Rate limit **per connection**: 100 ops/s, 20 presence frames/s → WS `error` with `code: rate_limited` (and HTTP 429 on `POST /mutations` if that path is used as a flood).

HTTP `POST /mutations` and WS `mutate` share `ApplyBatch`. After commit the room broadcasts.

### Visibility on the stream

`ListOps` on the store stays an unfiltered replication log. Filtering happens in the API/hub layer with `CanSeeThread` + participant lookup.

- Thread/message ops: drop if the subscriber cannot see that thread.
- Task, checklist, review, `agent.run`: all workspace members.
- A non-participant must not receive ops for a private thread, in catch-up or live.

### Timeouts

[`server/cmd/server/main.go`](../../server/cmd/server/main.go) today: `ReadTimeout` and `WriteTimeout` 30s. That kills a WS.

- Keep `ReadHeaderTimeout` (10s).
- Set `ReadTimeout` and `WriteTimeout` to 0.
- Bound REST with `http.TimeoutHandler` (or equivalent per-request timeout).
- After upgrade, the hub owns the conn (ping/pong + 60s idle).
- Acceptance: a test connection stays open > 35s.

## Acceptance criteria

- [ ] `GET /v1/workspaces/{id}/snapshot` returns the filtered snapshot and oplog `seq` for a member; 401/403/404 as specified.
- [ ] `POST /v1/workspaces/{id}/mutations` applies a `task.create`, returns `{ applied, seq }`, and a second POST with the same `id` returns the original op without duplicating the task.
- [ ] A WS subscriber receives that mutation as an `ops` frame (HTTP write → socket echo).
- [ ] `GET .../ops?since=` catch-up matches what the socket would have streamed, including visibility.
- [ ] A user who cannot `CanSeeThread` never receives that thread's message/thread ops on HTTP or WS.
- [ ] `hello` with a lag that is still above `OldestSeq` yields `missed: true` and gap `ops` before live frames.
- [ ] `hello` with `lastSeq < OldestSeq` (injected) yields `resync: true`.
- [ ] Presence updates fan out and disappear 15s after last heartbeat; `oplog` / Postgres row counts do not change.
- [ ] Typing frames fan out and are not persisted.
- [ ] Exceeding 100 ops/s or 20 presence/s on one connection is `rate_limited`.
- [ ] A WS connection lives longer than 35s (timeouts do not kill it).
- [ ] Every `domain.AllOpKinds` kind is handled by `ApplyBatch` (table test).
- [ ] `memstore` and `pgstore` still pass `storetest`. `go test ./...` in `server/` is green.

## Testing

- Package tests on `internal/ops` per kind (authz, idempotency, events, rollback).
- `httptest` for snapshot / ops / mutations (auth and membership).
- WS tests with `coder/websocket` against `httptest.Server` (hello, echo, visibility leak, ping, resync inject, rate limit, >35s hold).
- No frontend tests in this feature.

## Files (expected)

| Path | Role |
| --- | --- |
| `server/internal/ops/` | `ApplyBatch`, per-kind handlers, event derivation |
| `server/internal/api/` | snapshot / ops / mutations handlers, WS upgrade, query JWT |
| `server/internal/ws/` (or `api/hub.go`) | Hub, Room, presence TTL, broadcast, ping |
| `server/cmd/server/main.go` | Read/WriteTimeout |
| `server/go.mod` | `github.com/coder/websocket` |
| `shared/api.md` | visibility rule for ops/stream |
| `docs/ROADMAP.md` | pointer + status when the feature ships |

Do not change `store.Store` unless a test proves `ListOps`/`OldestSeq` cannot support catch-up as specified. Prefer filtering above the store.

## Decisions

- Backend only. No optimistic UI. No `HttpClient` work.
- No oplog trim. `OldestSeq = 0` in both stores at runtime. Resync is a tested branch, not a production trigger.
- Specs live in `docs/specs/`; implementation plans in `docs/plans/`. No new `docs/phases/` file for this work.
- `coder/websocket`, not gorilla.
- Hub filters; the oplog table stays a raw log.
- `actorId` on writes is the JWT subject.

## Sequencing (for the later plan)

Eight cortes, one commit each. Detail belongs in `docs/plans/`, not here:

1. `GET snapshot`
2. `ApplyBatch` + task/checklist/review
3. Remaining `AllOpKinds` (thread/message/`thread.read`/`agent.run.*`)
4. `GET ops` + `POST mutations` + hub notify
5. WS hub: upgrade, hello/welcome, mutate, ack, echo, ping, timeouts
6. Catch-up `missed` + injected `resync`
7. Presence + typing transport
8. Rate limits + visibility-leak tests + ROADMAP status

## Rollback

Feature is additive routes + a new package. Revert the PR. No migration. Existing auth/tenancy routes stay.

## Related

- Roadmap fase 4: [`docs/ROADMAP.md`](../ROADMAP.md)
- Client port already expecting this: `frontend/src/client/httpClient.ts`
- Design notes (conversation): backend-only, no trim
