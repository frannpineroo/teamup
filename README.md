# teamup

Local-first workspace where humans and agents share one project context. Frontend React +
Vite, server Go + Postgres.

## Project structure

```
├── frontend/      React + Vite app
├── server/        Go API
│   ├── cmd/       server, migrate, seed
│   ├── internal/  api, auth, config, crypto, domain, seed, store (memstore, pgstore, storetest)
│   └── migrations/ goose SQL migrations, embedded in the binary
├── shared/        Normative specs: api.md and entities.md
└── docs/          Plans
```

## Specifications

`shared/api.md` (API, OAuth broker, sync protocol) and `shared/entities.md` (entity model)
are normative. Every implementation follows them; see `AGENTS.md`.

## Frontend

```bash
cd frontend
npm install
npm run dev          # http://localhost:5173, proxies /v1 to the server on :8787
npm test -- --run
npm run lint
npm run build
```

## Server

Go version is pinned in `server/go.mod`. Router chi, Postgres driver pgx, migrations goose.

Without a database the server uses the in-memory store, which starts empty, and enables
`POST /v1/auth/dev-login` (it needs the id of an existing user):

```bash
cd server && go run ./cmd/server     # http://localhost:8787
```

With Postgres (the local Docker database on `127.0.0.1:5433` is described in `AGENTS.md`):

```bash
docker compose up -d --wait
set -a; source .env; set +a
cd server
go run ./cmd/server           # applies pending migrations on start
go run ./cmd/seed -owner <email>  # after your first sign-in: org + workspace, idempotent
go run ./cmd/migrate status   # up | down | status | reset
```

Every variable is listed in `.env.example`. With `TEAMUP_DB_URL` set, the server refuses to
start without `TEAMUP_JWT_SECRET` and `TEAMUP_ENCRYPTION_KEY`.

Tests:

```bash
cd server && go test ./...
```

With `TEAMUP_TEST_DB_URL` set, the run also covers the Postgres store contract and a
migration up/down/up round trip, each in a throwaway schema.

## Status by phase

**Phase 0: frontend normalization (partial)**
- Frontend moved to `frontend/`, Vitest and CI.
- Pending: store normalization and the `WorkspaceClient` port from `api.md`;
  `frontend/src/lib/client.ts` does not follow the spec yet.

**Phase 1: schema and persistence (done)**
- Postgres schema for every server-side table in `entities.md`, with check constraints for
  the enums and the uniqueness rules as constraints.
- `store.Store` with two implementations, `memstore` and `pgstore`, held to one contract
  test suite (`internal/store/storetest`), including the thread visibility rule.
- Idempotent seed: one org and one workspace ("Mi organización" / "Espacio principal")
  owned by an existing user. No users or content are invented.

**Phase 2: auth and tenancy (done)**
- OAuth broker from `api.md`: `GET /v1/auth/{provider}/start`, `GET .../callback`,
  `POST /v1/auth/token`, `POST /v1/auth/logout`. PKCE S256 between desktop and server,
  loopback-only redirect, single-use auth code valid for 60 seconds.
- Provider tokens encrypted with AES-256-GCM. A new identity with a verified email that
  matches an existing user is linked to that user.
- HS256 access tokens (15 minutes; `sub`, `sid`, `orgs`). Refresh tokens stored hashed,
  rotated on every use; presenting a rotated token revokes the device's session chain.
- `GET /v1/me`, `POST /v1/orgs`, `GET /v1/orgs/{orgId}/members`,
  `POST /v1/orgs/{orgId}/invitations` (token returned once, bound to the invited email,
  admins cannot grant owner), `POST /v1/invitations/accept`, `GET|POST /v1/orgs/{orgId}/agents`.

**Phase 3: desktop local-first (pending)**

**Phase 4: real-time sync (pending)** — snapshot, ops, mutations and the WebSocket
channel. The store already implements snapshot, ops and transactional apply.

**Phases 5 and 6 (pending)**

## CI

GitHub Actions runs the frontend (tsc, oxlint, Vitest) and the server (gofmt, go vet,
go test against Postgres 16).
