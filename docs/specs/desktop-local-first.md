# Desktop local-first (fase 3a)

Feature spec for the Wails desktop client: sign-in, local storage and sync against the
fase 4 server. [`shared/api.md`](../../shared/api.md) and
[`shared/entities.md`](../../shared/entities.md) stay normative for wire shapes, the auth
flow and the op vocabulary. This document binds **how** `desktop/` implements the
`BridgeClient` contract, what is in scope, and how we know it is done.

Fase 3 is split in two specs. This one (3a) delivers a usable desktop app with data and
sync. Fase 3b (Git: `GitService` tests, `Git*` bridge methods, workspace folder,
`device_workspaces`) is [`docs/superpowers/specs/2026-09-23-desktop-git-design.md`](../superpowers/specs/2026-09-23-desktop-git-design.md).

## Context

The frontend already ships `BridgeClient` (`frontend/src/client/bridgeClient.ts`), which
calls `window.teamup.*` and listens to `teamup:*` Wails events. Nothing on the Go side
answers it. The server (fase 4) now exposes snapshot, ops, mutations and the WebSocket
stream, so a desktop client has something to sync against.

After this feature the desktop app opens, signs in with GitHub or Google, paints the last
known workspace from disk before the network answers, accepts edits offline, and
converges with the browser client when it reconnects.

## Current state

Exists:

- `frontend/src/client/bridgeClient.ts`: the method and event contract (below)
- `frontend/src/domain/apply.ts`: the frontend applies every op, optimistic or remote
- Server: `/v1/auth/{provider}/start|callback`, `/v1/auth/token`, `/v1/auth/logout`,
  `/v1/me`, `GET snapshot`, `GET ops`, `POST mutations`, WS `/stream`
- `desktop/go.mod` with Wails v3 (beta), `modernc.org/sqlite`, `go-keyring`,
  `coder/websocket` already required
- `desktop/internal/gitsvc` (no tests; fase 3b)

Missing:

- Everything under `desktop/` except `gitsvc`: app entry point, bridge, auth, local store,
  sync service

## Depends on

- Fase 0: `WorkspaceClient` port and `BridgeClient`
- Fase 2: OAuth broker with PKCE, device sessions, refresh rotation
- Fase 4: snapshot / ops / mutations / stream

## Unblocks

- Fase 3b (Git and workspace folder on the same bridge)
- Fase 6 (agent runs need a local desktop)

## Scope

**In:**

- `desktop/cmd/teamup`: Wails v3 app that serves the built frontend (`frontend/dist`) and
  binds the bridge as `window.teamup`
- `desktop/internal/bridge`: every `BridgeApi` method; `Git*`, `OpenWorkspace` and
  `PickWorkspaceFolder` return an "unavailable" error until fase 3b
- `desktop/internal/auth`: PKCE loopback sign-in, refresh token in the OS keychain,
  refresh, sign-out
- `desktop/internal/localstore`: storage interface + SQLite implementation (snapshot,
  oplog, outbox, device id)
- `desktop/internal/syncsvc`: per-workspace sync loop (catch-up, live ops, outbox drain,
  backoff, resync, compaction, presence heartbeat)
- Spec amendment to `shared/entities.md` (below)

**Out:**

- Fase 3b: `GitService` tests, `Git*` methods, `OpenWorkspace`, `PickWorkspaceFolder`,
  `device_workspaces`
- Mirroring presence into SQLite. Presence arrives in `welcome` milliseconds after
  connecting; a cold-start mirror is not worth a table yet.
- A Go implementation of op application. The desktop never materializes entities.
- Installers, code signing, auto-update, multiple windows, OS notifications
- Server changes. If a gap appears, amend the spec and the server in the same change.

## Relevant specs

- `shared/api.md`: authentication (PKCE broker, loopback redirect, refresh rotation),
  workspace data endpoints, WebSocket frames, local-first client contract
- `shared/entities.md`: entity shapes; the desktop section is amended below

### Amendment to `shared/entities.md` (same change as the code)

`entities.md` lists `desktop/internal/store` + "local SQLite schema" as a third mirror of
the entity model. Replace that line: the desktop keeps the **server snapshot as a document
plus the oplog tail and an outbox** in local SQLite, and never applies ops itself. The
frontend applies ops (`domain/apply.ts`), so the desktop cannot drift from the entity
model. `device_workspaces` stays local-only as specified (fase 3b).

## Architecture

```
Frontend (React)  --window.teamup.*-->  bridge  --events teamup:*-->  Frontend
                                          |
                    +---------------------+---------------------+
                    |                     |                     |
                  auth               localstore              syncsvc
     (PKCE, keychain, refresh)   (interface + SQLite)   (HTTP + WS per workspace)
                    |                                           |
                    +------------------ server -----------------+
```

- `bridge` is thin: argument decoding, error mapping, event emission. No sync logic.
- `auth` owns tokens. `syncsvc` asks it for a valid access token and reports a 401 back to
  it. The access token lives in memory only.
- `localstore.Store` is an interface so the storage engine can change without touching
  `syncsvc` or `bridge`. The only implementation is SQLite (`modernc.org/sqlite`, no cgo)
  with its own embedded migrations.
- `syncsvc` runs one loop per resumed workspace. The frontend opens one workspace at a
  time; the design does not prevent more.
- Server base URL: `TEAMUP_SERVER_URL`, default `http://localhost:8787`. All server
  traffic goes through the Go side, which sends no `Origin` header, so the stream's origin
  check and `TEAMUP_CORS_ORIGINS` do not apply to the desktop.

### Bridge contract

Exactly the `BridgeApi` type in `bridgeClient.ts`. Methods:

| Method | 3a behaviour |
| --- | --- |
| `Session()` | refresh from keychain, then `GET /v1/me` and cache it; if the server is unreachable and a refresh token is stored, the cached `/me`; `null` if no token or the refresh is rejected |
| `SignIn(provider)` | PKCE flow, then same as `Session()` |
| `SignOut()` | `POST /v1/auth/logout`, delete keychain entry, stop sync loops |
| `Snapshot(ws)` | local snapshot if present, else `GET snapshot`, store, return |
| `Mutate(ws, opsJson)` | append to outbox, return |
| `PublishPresence(ws, json)` | remember as last presence; send if connected |
| `Typing(ws, threadId)` | send if connected, else drop |
| `Resume(ws, lastSeq)` | replay + start or re-point the sync loop |
| `Git*`, `OpenWorkspace`, `PickWorkspaceFolder` | error `not_found`, message "available in fase 3b" |

Events (payload shapes as `bridgeClient.ts` reads them):

- `teamup:ops` → `Op[]`
- `teamup:presence` → `Presence[]`
- `teamup:typing` → `{ threadId, actorId }`
- `teamup:status` → `{ status, detail?, resync? }`, `status` in
  `offline | connecting | syncing | live | error`

Errors returned to the frontend carry an `api.md` code (`unauthorized`, `forbidden`,
`not_found`, `bad_request`, `internal`, ...), never a raw Go error string with local paths.

### Local store

Per workspace:

- `snapshots(workspace_id pk, seq, body json, fetched_at)`: the last server snapshot
- `ops(workspace_id, seq, body json)`, primary key `(workspace_id, seq)`: server ops with
  `seq` greater than the snapshot's
- `outbox(workspace_id, position, op_id unique, body json, created_at)`: local ops not yet
  accepted by the server, in submission order

Global: `device(id, name)`. The device id is generated once and sent as `deviceId` on
`POST /v1/auth/token` and as `clientId` on mutations and `hello`.

Global: `me(id pk = 1, body json, fetched_at)`: the last `GET /v1/me` answer. The frontend
calls `session()` before anything else, so without this copy an offline launch never
reaches the local snapshot. `SignOut` deletes it.

Global: `owner(id pk = 1, user_id)`: the account the local data belongs to. Every `/me`
answer (`Session`, `SignIn`) claims it; when the user id differs, snapshots, ops and the
outbox are deleted first and running sync loops stop. One account's private threads and
unsent ops never reach the next account that signs in on the same machine.

The local head is `max(snapshot.seq, max(ops.seq))`.

### Sign-in and session

- `SignIn`: generate verifier (64 random bytes) and S256 challenge, listen on
  `127.0.0.1:<ephemeral>`, open the system browser at
  `/v1/auth/{provider}/start?redirect_uri=http://127.0.0.1:<port>/callback&code_challenge&state`,
  wait for the loopback (timeout 5 minutes), compare `state` exactly, exchange with
  `POST /v1/auth/token`, store the refresh token in the keychain.
- Refresh tokens rotate on every use: the new one replaces the old in the keychain before
  anything else uses it.
- A refresh that returns `unauthorized` clears the keychain entry and ends the session
  (`teamup:status` `error`, frontend shows sign-in).

### Read path

- `Snapshot(ws)` never waits for the network when a local snapshot exists, even a stale
  one; `Resume` brings it up to date.
- `Resume(ws, lastSeq)`, in order:
  1. emit local `ops` with `seq > lastSeq` as `teamup:ops`
  2. emit the outbox contents as `teamup:ops` so optimistic state survives a restart
  3. connect the WS and send `hello` with the local head

### Live path

- `ops` frames: store, then emit `teamup:ops`. Store-then-emit means a crash never shows
  the user an op that is not on disk.
- `welcome.missed`: the gap arrives as `ops` frames; handled like live ops.
- `welcome.resync`: `GET snapshot`, replace the local snapshot, delete local ops, emit
  `teamup:status` with `resync: true` (the frontend refetches `Snapshot`). Pending outbox
  ops are not in the fresh snapshot, but a resync only happens while connected, so the
  outbox drains right after and the server's echo brings them back as `teamup:ops`.
- Compaction: when a workspace holds more than 1000 local ops, fetch a fresh snapshot and
  delete ops with `seq <=` its `seq`. The Go side never folds ops itself.
- Presence heartbeat: while connected, resend the last presence every 5 s.
- Status: `connecting` while dialing, `syncing` while replaying a gap or draining the
  outbox, `live` when both are done, `offline` after a dropped connection.

### Write path (outbox)

- Drain only while connected, in order, batches of at most 100 ops (the server rate
  limit), `POST /mutations` with `clientId` = device id. Op `id` is the idempotency key, so
  resending an accepted op is safe.

| Response | Action |
| --- | --- |
| 200 | delete the batch from the outbox; the echo arrives on the WS |
| network error, 5xx, 429 | keep the batch, retry with backoff |
| 401 | refresh once and retry; if refresh fails, end the session |
| 400, 403 | the batch was rejected whole: resend its ops one by one; drop the ones rejected alone, keep going, then emit `teamup:status` with `resync: true` and a `detail` |

### Reconnect and backoff

- WS reconnect and outbox retry share one policy: exponential from 1 s to 30 s with full
  jitter, reset after a successful connection or batch.
- Every dial fetches a valid access token first (the stream checks the token only at the
  handshake).
- Clocks and random sources are injectable for tests.

## Acceptance criteria

- [ ] The app starts, and with no keychain entry `Session()` returns `null`.
- [ ] `SignIn('github')` and `SignIn('google')` complete against the real server with
      OAuth credentials; a mismatched `state` is rejected; the refresh token is in the
      keychain and rotates on refresh.
- [ ] With a stored session, a local snapshot and the server down, `Session` returns the
      cached `/me`, `Snapshot` returns the local snapshot and the UI paints.
- [ ] Ops mutated offline survive an app restart (replayed by `Resume`) and reach the
      server on reconnect; a browser client sees them.
- [ ] Ops written in the browser appear in the desktop live.
- [ ] `welcome.resync` replaces the local snapshot and emits `resync: true`.
- [ ] A batch with one forbidden op still delivers the valid ops; the forbidden one leaves
      the outbox and the frontend is told to resync.
- [ ] A user who cannot see a private thread never receives its ops on the desktop.
- [ ] Local ops over 1000 trigger compaction.
- [ ] `SignOut` revokes the server session and clears the keychain.
- [ ] `go test ./...` is green in `desktop/` and in `server/`.

## Testing

- **Unit, fake server** (`httptest`, no Wails): `localstore` against SQLite in a temp dir;
  `syncsvc` for catch-up, `missed`, `resync`, drain in batches of 100, backoff on 5xx/429,
  rejected-op isolation, 401 refresh, reconnect, `Resume` replay order; `auth` for the
  full PKCE flow with a simulated browser, `state` mismatch and refresh rotation (keychain
  behind an interface with an in-memory fake); `bridge` for error mapping and event names.
- **End-to-end, real server**: removed together with the demo fixture (the seed creates no
  users, so there is no second account to converge with). Cross-device behavior is
  covered by the manual checklist.
- **Wails shell**: manual checklist, run once before merge with Postgres and real OAuth:
  1. start the server and the app; sign in with GitHub
  2. the workspace renders; quit and relaunch with the server stopped: it still renders
  3. edit a task offline; start the server; the edit appears in the browser client
  4. edit in the browser; it appears in the desktop without reload
  5. sign out; relaunch opens the system browser for GitHub sign-in (the frontend has no
     sign-in screen: it calls `signIn('github')` when `session()` is `null`)

## Files (expected)

| Path | Role |
| --- | --- |
| `desktop/cmd/teamup/` | Wails entry point, window, asset serving, bridge binding |
| `desktop/internal/bridge/` | `BridgeApi` methods, error mapping, event emission |
| `desktop/internal/auth/` | PKCE loopback, keychain interface + `go-keyring` impl, token refresh |
| `desktop/internal/localstore/` | `Store` interface, SQLite impl, migrations |
| `desktop/internal/syncsvc/` | sync loop, outbox drain, backoff, compaction |
| `desktop/internal/e2e/` | end-to-end test against the real server |
| `shared/entities.md` | desktop storage amendment |
| `docs/ROADMAP.md` | status when the feature ships |
| `AGENTS.md` | how to run the desktop app and its tests |

## Decisions

- Snapshot document + oplog tail + outbox in SQLite; no entity tables, no Go op
  application. The frontend's `apply.ts` stays the only client-side implementation.
- Storage behind `localstore.Store` so the engine can change later.
- Outbox drains over `POST /mutations`, not WS `mutate`: HTTP gives one response per batch,
  which makes rejection handling simple. The WS carries reads, presence and typing.
- The device id doubles as `clientId`.
- Real OAuth for manual testing.
- Wails v3 is beta. If a blocker appears in the shell, the Go packages below it are
  unaffected; record the workaround in the plan.

## Sequencing (for the later plan)

One commit per corte. Detail belongs in `docs/plans/`:

1. `localstore`: interface, SQLite, migrations, device id
2. `auth`: keychain interface, PKCE loopback, token exchange, refresh, sign-out
3. `syncsvc`: snapshot fetch, WS connect, `hello`, live ops, `missed`, `resync`
4. `syncsvc`: outbox drain, response table, backoff
5. `syncsvc`: `Resume` replay, compaction, presence heartbeat, status events
6. `bridge`: methods, error mapping, events, fase 3b stubs
7. `cmd/teamup`: Wails shell, asset serving, config
8. End-to-end test, `entities.md` amendment, `AGENTS.md`, ROADMAP status

## Rollback

Additive: new packages under `desktop/`. Revert the commits. The server and the browser
client do not change.

## Related

- Fase 3b spec (Git, workspace folder): [`docs/superpowers/specs/2026-09-23-desktop-git-design.md`](../superpowers/specs/2026-09-23-desktop-git-design.md)
- [`docs/specs/realtime-sync.md`](realtime-sync.md): the server side this client talks to
