# teamup

Full-stack workspace for humans and agents. Frontend React + Vite, backend Go + PostgreSQL.

## Project Structure

```
├── frontend/          # React + Vite frontend
├── server/           # Go backend
│   ├── cmd/          # Command-line tools
│   ├── internal/     # Internal packages
│   ├── migrations/   # Goose database migrations
│   └── queries/      # sqlc SQL queries
├── shared/           # Normative specifications
└── docs/             # Documentation and plans
```

## Frontend

React 19 + Vite 8 + TypeScript 6.

```bash
cd frontend
npm install
npm run dev      # Start dev server on :3000
npm test         # Run tests
npm run lint     # Run oxlint
npm run build    # Build for production
```

## Backend

Go 1.23+ with chi router, goose migrations, sqlc queries.

```bash
cd server
make server            # Run server on :8080
make migrate-up        # Run database migrations
make migrate-status    # Check migration status
go run cmd/seed/main.go  # Seed development data
```

**Environment variables:**

```bash
# Server
PORT=8080
ALLOWED_ORIGIN=http://localhost:3000

# Database
DATABASE_URL=postgres://postgres:postgres@localhost:5432/teamup?sslmode=disable

# JWT & Auth
TEAMUP_JWT_SECRET=your-secure-secret-here-min-32-chars
ACCESS_TOKEN_TTL=15m

# OAuth GitHub
GITHUB_CLIENT_ID=your-github-client-id
GITHUB_CLIENT_SECRET=your-github-client-secret

# OAuth Google
GOOGLE_CLIENT_ID=your-google-client-id.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=your-google-client-secret
```

**Nota**: Los secrets OAuth no están incluidos en el repo. Para probar OAuth localmente:
1. Creá una GitHub OAuth App en https://github.com/settings/developers
2. Creá una Google OAuth Client en https://console.cloud.google.com/apis/credentials
3. Configurá redirect URI: `http://127.0.0.1:PORT/callback` (loopback para PKCE desktop)

## Normative Specifications

- `shared/api.md` — REST API contract, OAuth PKCE, WebSocket sync
- `shared/entities.md` — Database schema, entities, oplog

## Development Phases

**✅ Phase 0: Frontend Normalization**
- Frontend restructured to `frontend/` subdirectory
- WorkspaceClient interface with MockClient implementation
- Vitest tests, GitHub Actions CI

**✅ Phase 1: Server + Schema**
- Go server with chi router, structured logging, health endpoint
- Goose migrations for all entities (users, orgs, workspaces, tasks, threads, messages, events, oplog, sessions)
- sqlc queries for type-safe database access
- Seed command with development data

**✅ Phase 2: Auth + Tenancy**
- OAuth GitHub + Google with PKCE S256
- JWT access tokens (15 min, HS256) + rotating refresh tokens (30 days, hashed)
- `POST /v1/auth/{provider}/start` - Start OAuth flow with code challenge
- `POST /v1/auth/{provider}/callback` - Exchange code for tokens
- `POST /v1/auth/refresh` - Refresh access token (rotates refresh)
- `POST /v1/auth/logout` - Invalidate session
- `GET /v1/me` - Current user identity
- `POST /v1/orgs`, `GET /v1/orgs/{id}/members` - Organization management
- `POST /v1/orgs/{id}/invitations` - Invite members
- `GET/POST /v1/orgs/{id}/agents` - Agent management
- Authorization middleware (JWT validation, user context)
- Redirect URI validation for loopback (desktop PKCE ready)

**🚧 Phase 3: Desktop Local-First** (Pending)
- Wails v3 desktop wrapper
- SQLite local replica with sync state
- GitService with go-git

**🚧 Phase 4: Real-Time Sync** (Pending)
- WebSocket hub per workspace
- Oplog streaming, presence system
- Optimistic UI with conflict resolution

**🚧 Phase 5-6: Collaboration + Agents** (Pending)
- Live messages, typing indicators, mentions
- Agent runs, real-time agent state updates

## CI/CD

GitHub Actions runs on every push/PR:
- TypeScript type checking
- Linting (oxlint)
- Tests (Vitest)

## License

Private prototype. No auth, no real agents yet — mock data only.
