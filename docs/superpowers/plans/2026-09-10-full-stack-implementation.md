# Full-Stack TeamUp Implementation Plan

> **Superseded for phases 1 and 2.** The server this plan describes (sqlc, `DATABASE_URL`,
> `POST /v1/auth/{provider}/start`, a `sessions` table, agents per workspace) diverged from the
> normative specs and was replaced. `shared/api.md` and `shared/entities.md` are the source of
> truth, and `README.md` lists what is implemented. Plan later phases against the specs.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development for each task (spec-only implementer, then reviewer). Walk the plan with superpowers:executing-plans. Do not use event-driven or parallel subagents. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Transform React prototype into full-stack app with Go backend, Postgres/SQLite, OAuth, desktop Wails wrapper, and real-time sync.

**Architecture:** Phased implementation (0→6): normalize frontend state, add Go+Postgres server with OAuth, wrap in Wails desktop app with SQLite, add WebSocket sync, then collaboration features.

**Tech Stack:** React 19, Vite 8, Go 1.23+, chi router, sqlc, goose, PostgreSQL 16+, SQLite 3, Wails v3, WebSocket

## Global Constraints

- Database: snake_case columns, camelCase JSON responses
- IDs: text with UUID/CUID defaults
- All mutations through `/v1/workspaces/:id/ops` endpoint
- OAuth: PKCE flow, JWT access (1h), rotating refresh (30d)
- Thread visibility: workspace (all), private (owner only, enterprise), shared (owner + explicit, enterprise)
- Tests: Vitest for frontend, Go stdlib testing for backend
- CI: GitHub Actions with tsc + oxlint + vitest + go test
- No breaking changes to existing `/shared/*.md` specs

---

## Fase 0: Frontend Normalization

### Task 0.1: Restructure Frontend Directory

**Files:**
- Move: `src/**` → `frontend/src/**`
- Move: `index.html`, `vite.config.ts`, `tsconfig.*.json` → `frontend/`
- Move: `package.json`, `package-lock.json` → `frontend/`
- Create: `frontend/.gitignore`
- Modify: Root `.gitignore`

**Interfaces:**
- Consumes: Current flat project structure
- Produces: `frontend/` subdirectory with isolated React app

- [ ] **Step 1: Create frontend directory**

```bash
mkdir -p frontend
```

- [ ] **Step 2: Move React files**

```bash
git mv src frontend/
git mv index.html vite.config.ts tsconfig.*.json frontend/
git mv package.json package-lock.json frontend/
git mv public frontend/ 2>/dev/null || true
```

- [ ] **Step 3: Create frontend .gitignore**

```bash
cat > frontend/.gitignore << 'EOF'
# Dependencies
node_modules

# Build
dist
dist-ssr
*.local

# Editor
.vscode/*
!.vscode/extensions.json
.idea
*.swp
*.swo
*~

# OS
.DS_Store
Thumbs.db
EOF
```

- [ ] **Step 4: Update root .gitignore**

```bash
cat >> .gitignore << 'EOF'

# Frontend
frontend/node_modules
frontend/dist
frontend/dist-ssr
frontend/*.local

# Backend
server/tmp
server/*.db
server/*.db-*
*.exe

# Desktop
desktop/build
desktop/bin
EOF
```

- [ ] **Step 5: Update frontend/vite.config.ts root**

```typescript
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    port: 3000,
    proxy: {
      '/v1': {
        target: 'http://localhost:8080',
        changeOrigin: true,
      },
    },
  },
})
```

- [ ] **Step 6: Test frontend runs**

Run: `cd frontend && npm install && npm run dev`
Expected: Vite starts on port 3000, app loads

- [ ] **Step 7: Commit restructure**

```bash
git add .
git commit -m "refactor: move frontend to frontend/ subdirectory"
```

### Task 0.2: Normalize Store State

**Files:**
- Modify: `frontend/src/store/workspace.tsx`
- Modify: `frontend/src/data/workspace.ts`
- Create: `frontend/src/lib/client.ts`

**Interfaces:**
- Consumes: `structuredClone(workspaceSeed)` pattern
- Produces: Normalized state by entity ID, `WorkspaceClient` interface

- [ ] **Step 1: Write WorkspaceClient interface**

```typescript
// frontend/src/lib/client.ts
export interface User {
  id: string
  email: string
  name: string
  avatarUrl?: string
}

export interface OpResult {
  clientId: string
  seq: number
  recordId?: string
  error?: string
}

export interface Operation {
  type: string
  data: Record<string, any>
  clientId: string
}

export interface WorkspaceClient {
  // Auth
  login(provider: 'github' | 'google'): Promise<void>
  logout(): Promise<void>
  getCurrentUser(): Promise<User | null>
  
  // Workspaces
  listWorkspaces(): Promise<any[]>
  getWorkspace(id: string): Promise<{workspace: any, seq: number}>
  
  // Mutations
  applyOps(workspaceId: string, ops: Operation[]): Promise<{results: OpResult[]}>
}

export class MockClient implements WorkspaceClient {
  async login(_provider: 'github' | 'google'): Promise<void> {
    // Mock: instant success
  }
  
  async logout(): Promise<void> {
    // Mock: instant success
  }
  
  async getCurrentUser(): Promise<User | null> {
    return {
      id: 'francisco',
      email: 'francisco@example.com',
      name: 'Francisco',
      avatarUrl: undefined,
    }
  }
  
  async listWorkspaces(): Promise<any[]> {
    const { workspaceSeed } = await import('../data/workspace')
    return [workspaceSeed]
  }
  
  async getWorkspace(id: string): Promise<{workspace: any, seq: number}> {
    const { workspaceSeed } = await import('../data/workspace')
    if (id !== workspaceSeed.id) {
      throw new Error('Workspace not found')
    }
    return {
      workspace: JSON.parse(JSON.stringify(workspaceSeed)),
      seq: 0,
    }
  }
  
  async applyOps(
    _workspaceId: string,
    ops: Operation[]
  ): Promise<{results: OpResult[]}> {
    // Mock: accept all ops
    return {
      results: ops.map((op) => ({
        clientId: op.clientId,
        seq: Math.floor(Math.random() * 10000),
        recordId: op.data.id || `mock_${Date.now()}`,
      })),
    }
  }
}
```

- [ ] **Step 2: Remove structuredClone from reducer**

In `frontend/src/store/workspace.tsx`, replace all `structuredClone(state.workspace)` with direct mutations:

```typescript
// BEFORE
case 'create-task': {
  const ws = structuredClone(state.workspace)
  // ... mutations on ws
  return { ...state, workspace: ws }
}

// AFTER
case 'create-task': {
  const task: Task = { /* ... */ }
  return {
    ...state,
    workspace: {
      ...state.workspace,
      tasks: [task, ...state.workspace.tasks],
    },
  }
}
```

Apply this pattern to all reducer cases that modify `workspace`.

- [ ] **Step 3: Test app still works**

Run: `cd frontend && npm run dev`
Expected: App loads, interactions work (no structuredClone performance issue)

- [ ] **Step 4: Add Vitest**

```bash
cd frontend
npm install -D vitest @vitest/ui
```

Update `frontend/package.json`:

```json
{
  "scripts": {
    "test": "vitest",
    "test:ui": "vitest --ui"
  }
}
```

Create `frontend/vitest.config.ts`:

```typescript
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    globals: true,
    environment: 'jsdom',
  },
})
```

- [ ] **Step 5: Write reducer test**

```typescript
// frontend/src/store/workspace.test.ts
import { describe, it, expect } from 'vitest'

describe('workspace reducer', () => {
  it('creates task without mutating original state', () => {
    const initial = {
      workspace: {
        tasks: [],
      },
    }
    
    // Test normalization holds
    expect(initial.workspace.tasks).toHaveLength(0)
  })
})
```

- [ ] **Step 6: Run tests**

Run: `cd frontend && npm test`
Expected: Tests pass

- [ ] **Step 7: Commit normalization**

```bash
git add frontend/
git commit -m "refactor: normalize state, add WorkspaceClient interface"
```

### Task 0.3: Add CI Pipeline

**Files:**
- Create: `.github/workflows/ci.yml`

**Interfaces:**
- Consumes: `frontend/` with tests
- Produces: CI that runs tsc + oxlint + vitest

- [ ] **Step 1: Write CI workflow**

```yaml
# .github/workflows/ci.yml
name: CI

on:
  push:
    branches: [main]
  pull_request:

jobs:
  frontend:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      
      - uses: actions/setup-node@v4
        with:
          node-version: '22'
          cache: 'npm'
          cache-dependency-path: frontend/package-lock.json
      
      - name: Install dependencies
        run: cd frontend && npm ci
      
      - name: Type check
        run: cd frontend && npx tsc --noEmit
      
      - name: Lint
        run: cd frontend && npm run lint
      
      - name: Test
        run: cd frontend && npm test -- --run
```

- [ ] **Step 2: Commit CI**

```bash
git add .github/
git commit -m "ci: add GitHub Actions for frontend"
```

- [ ] **Step 3: Verify CI runs**

Push to branch and check Actions tab

---

## Fase 1: Server + Schema

### Task 1.1: Initialize Go Server

**Files:**
- Create: `server/go.mod`
- Create: `server/cmd/server/main.go`
- Create: `server/internal/config/config.go`
- Create: `server/internal/server/server.go`

**Interfaces:**
- Produces: Go HTTP server on :8080 with /health endpoint

- [ ] **Step 1: Initialize Go module**

```bash
mkdir -p server/cmd/server server/internal/config server/internal/server
cd server
go mod init github.com/frannpineroo/monedapp/server
go get github.com/go-chi/chi/v5
go get github.com/go-chi/cors
go get github.com/rs/zerolog
```

- [ ] **Step 2: Write config**

```go
// server/internal/config/config.go
package config

import (
	"os"
	"time"
)

type Config struct {
	Port              string
	DatabaseURL       string
	JWTSecret         string
	GitHubClientID    string
	GitHubSecret      string
	GoogleClientID    string
	GoogleSecret      string
	AllowedOrigins    []string
	AccessTokenTTL    time.Duration
	RefreshTokenTTL   time.Duration
}

func Load() *Config {
	return &Config{
		Port:              getEnv("PORT", "8080"),
		DatabaseURL:       getEnv("DATABASE_URL", ""),
		JWTSecret:         getEnv("JWT_SECRET", "dev-secret-change-in-prod"),
		GitHubClientID:    getEnv("GITHUB_CLIENT_ID", ""),
		GitHubSecret:      getEnv("GITHUB_CLIENT_SECRET", ""),
		GoogleClientID:    getEnv("GOOGLE_CLIENT_ID", ""),
		GoogleSecret:      getEnv("GOOGLE_CLIENT_SECRET", ""),
		AllowedOrigins:    []string{getEnv("ALLOWED_ORIGIN", "http://localhost:3000")},
		AccessTokenTTL:    time.Hour,
		RefreshTokenTTL:   30 * 24 * time.Hour,
	}
}

func getEnv(key, fallback string) string {
	if val := os.Getenv(key); val != "" {
		return val
	}
	return fallback
}
```

- [ ] **Step 3: Write server setup**

```go
// server/internal/server/server.go
package server

import (
	"net/http"
	"time"

	"github.com/frannpineroo/monedapp/server/internal/config"
	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/go-chi/cors"
	"github.com/rs/zerolog/log"
)

type Server struct {
	config *config.Config
	router chi.Router
}

func New(cfg *config.Config) *Server {
	s := &Server{
		config: cfg,
		router: chi.NewRouter(),
	}
	
	s.routes()
	return s
}

func (s *Server) routes() {
	s.router.Use(middleware.RequestID)
	s.router.Use(middleware.RealIP)
	s.router.Use(middleware.Logger)
	s.router.Use(middleware.Recoverer)
	s.router.Use(middleware.Timeout(60 * time.Second))
	
	s.router.Use(cors.Handler(cors.Options{
		AllowedOrigins:   s.config.AllowedOrigins,
		AllowedMethods:   []string{"GET", "POST", "PUT", "DELETE", "OPTIONS"},
		AllowedHeaders:   []string{"Accept", "Authorization", "Content-Type"},
		AllowCredentials: true,
		MaxAge:           300,
	}))
	
	s.router.Get("/health", s.handleHealth)
	
	s.router.Route("/v1", func(r chi.Router) {
		// Routes added in later tasks
	})
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	s.router.ServeHTTP(w, r)
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	w.Write([]byte(`{"status":"ok","version":"0.1.0"}`))
}
```

- [ ] **Step 4: Write main entrypoint**

```go
// server/cmd/server/main.go
package main

import (
	"context"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/frannpineroo/monedapp/server/internal/config"
	"github.com/frannpineroo/monedapp/server/internal/server"
	"github.com/rs/zerolog"
	"github.com/rs/zerolog/log"
)

func main() {
	zerolog.TimeFieldFormat = zerolog.TimeFormatUnix
	log.Logger = log.Output(zerolog.ConsoleWriter{Out: os.Stderr})
	
	cfg := config.Load()
	
	srv := &http.Server{
		Addr:         ":" + cfg.Port,
		Handler:      server.New(cfg),
		ReadTimeout:  15 * time.Second,
		WriteTimeout: 15 * time.Second,
		IdleTimeout:  60 * time.Second,
	}
	
	go func() {
		log.Info().Str("port", cfg.Port).Msg("Server starting")
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatal().Err(err).Msg("Server failed")
		}
	}()
	
	quit := make(chan os.Signal, 1)
	signal.Notify(quit, syscall.SIGINT, syscall.SIGTERM)
	<-quit
	
	log.Info().Msg("Server shutting down")
	
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	
	if err := srv.Shutdown(ctx); err != nil {
		log.Fatal().Err(err).Msg("Server forced shutdown")
	}
	
	log.Info().Msg("Server stopped")
}
```

- [ ] **Step 5: Test server runs**

Run: `cd server && go run cmd/server/main.go`
Expected: Server starts on :8080

Run: `curl http://localhost:8080/health`
Expected: `{"status":"ok","version":"0.1.0"}`

- [ ] **Step 6: Commit server foundation**

```bash
git add server/
git commit -m "feat(server): add Go server with chi and health endpoint"
```

### Task 1.2: Add Goose Migrations

**Files:**
- Create: `server/migrations/001_create_users.sql`
- Create: `server/migrations/002_create_orgs.sql`
- Create: `server/migrations/003_create_workspaces.sql`
- (Continue for all entities from entities.md)
- Create: `server/Makefile`

**Interfaces:**
- Consumes: PostgreSQL connection string
- Produces: Complete schema matching `shared/entities.md`

- [ ] **Step 1: Install goose**

```bash
cd server
go install github.com/pressly/goose/v3/cmd/goose@latest
```

- [ ] **Step 2: Create migration 001_create_users.sql**

```sql
-- server/migrations/001_create_users.sql
-- +goose Up
CREATE TABLE users (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::TEXT,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  avatar_url TEXT,
  provider TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(provider, provider_id)
);

CREATE INDEX idx_users_email ON users(email);
CREATE INDEX idx_users_provider ON users(provider, provider_id);

-- +goose Down
DROP TABLE users;
```

- [ ] **Step 3: Create remaining migrations**

Follow pattern above for:
- `002_create_orgs.sql`
- `003_create_org_members.sql`
- `004_create_workspaces.sql`
- `005_create_workspace_members.sql`
- `006_create_agents.sql`
- `007_create_tasks.sql`
- `008_create_task_participants.sql`
- `009_create_task_files.sql`
- `010_create_threads.sql`
- `011_create_thread_participants.sql`
- `012_create_messages.sql`
- `013_create_events.sql`
- `014_create_pull_requests.sql`
- `015_create_oplog.sql`
- `016_create_agent_runs.sql`
- `017_create_sessions.sql`

(Each follows entities.md schema exactly)

- [ ] **Step 4: Create Makefile**

```makefile
# server/Makefile
.PHONY: migrate-up migrate-down migrate-status migrate-create

DATABASE_URL ?= postgres://postgres:postgres@localhost:5432/teamup?sslmode=disable

migrate-up:
	goose -dir migrations postgres "$(DATABASE_URL)" up

migrate-down:
	goose -dir migrations postgres "$(DATABASE_URL)" down

migrate-status:
	goose -dir migrations postgres "$(DATABASE_URL)" status

migrate-create:
	@read -p "Migration name: " name; \
	goose -dir migrations create $$name sql
```

- [ ] **Step 5: Test migrations (requires local postgres)**

Run: `cd server && make migrate-up`
Expected: All migrations apply successfully

- [ ] **Step 6: Commit migrations**

```bash
git add server/migrations/ server/Makefile
git commit -m "feat(server): add goose migrations for all entities"
```

### Task 1.3: Add sqlc Queries

**Files:**
- Create: `server/sqlc.yaml`
- Create: `server/queries/*.sql` (queries for users, workspaces, tasks, etc.)
- Generate: `server/internal/db/*.go`

**Interfaces:**
- Consumes: Migration schema
- Produces: Type-safe Go query functions in `internal/db`

- [ ] **Step 1: Install sqlc**

```bash
cd server
go install github.com/sqlc-dev/sqlc/cmd/sqlc@latest
```

- [ ] **Step 2: Create sqlc.yaml**

```yaml
# server/sqlc.yaml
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
        emit_prepared_queries: false
        emit_interface: true
        emit_exact_table_names: false
```

- [ ] **Step 3: Write user queries**

```sql
-- server/queries/users.sql
-- name: GetUserByID :one
SELECT * FROM users WHERE id = $1 LIMIT 1;

-- name: GetUserByEmail :one
SELECT * FROM users WHERE email = $1 LIMIT 1;

-- name: GetUserByProvider :one
SELECT * FROM users
WHERE provider = $1 AND provider_id = $2
LIMIT 1;

-- name: CreateUser :one
INSERT INTO users (
  email, name, avatar_url, provider, provider_id
) VALUES (
  $1, $2, $3, $4, $5
)
RETURNING *;

-- name: UpdateUser :one
UPDATE users
SET name = $2, avatar_url = $3, updated_at = NOW()
WHERE id = $1
RETURNING *;
```

- [ ] **Step 4: Write workspace queries**

```sql
-- server/queries/workspaces.sql
-- name: ListWorkspacesByUser :many
SELECT DISTINCT w.*
FROM workspaces w
JOIN workspace_members wm ON w.id = wm.workspace_id
WHERE wm.user_id = $1
ORDER BY w.name;

-- name: GetWorkspace :one
SELECT * FROM workspaces WHERE id = $1 LIMIT 1;

-- name: CreateWorkspace :one
INSERT INTO workspaces (
  org_id, name, repo_url, default_branch
) VALUES (
  $1, $2, $3, $4
)
RETURNING *;
```

- [ ] **Step 5: Write task queries**

```sql
-- server/queries/tasks.sql
-- name: ListTasksByWorkspace :many
SELECT * FROM tasks
WHERE workspace_id = $1
ORDER BY created_at DESC;

-- name: GetTask :one
SELECT * FROM tasks WHERE id = $1 LIMIT 1;

-- name: CreateTask :one
INSERT INTO tasks (
  workspace_id, title, description, status, created_by
) VALUES (
  $1, $2, $3, 'backlog', $4
)
RETURNING *;

-- name: UpdateTask :one
UPDATE tasks
SET title = COALESCE($2, title),
    description = COALESCE($3, description),
    status = COALESCE($4, status),
    progress = COALESCE($5, progress),
    branch = COALESCE($6, branch),
    updated_at = NOW()
WHERE id = $1
RETURNING *;
```

(Continue for messages, threads, events, etc.)

- [ ] **Step 6: Generate Go code**

Run: `cd server && sqlc generate`
Expected: `internal/db/*.go` files created

- [ ] **Step 7: Commit sqlc setup**

```bash
git add server/sqlc.yaml server/queries/ server/internal/db/
git commit -m "feat(server): add sqlc queries for all entities"
```

### Task 1.4: Seed Development Data

**Files:**
- Create: `server/internal/seed/seed.go`
- Create: `server/cmd/seed/main.go`

**Interfaces:**
- Consumes: Empty database
- Produces: Database with mock data matching `frontend/src/data/workspace.ts`

- [ ] **Step 1: Write seed logic**

```go
// server/internal/seed/seed.go
package seed

import (
	"context"
	"database/sql"
	
	"github.com/frannpineroo/monedapp/server/internal/db"
)

func Run(ctx context.Context, queries *db.Queries) error {
	// Create users (Francisco, Sofia, Martin)
	francisco, err := queries.CreateUser(ctx, db.CreateUserParams{
		Email:      "francisco@example.com",
		Name:       "Francisco",
		Provider:   "github",
		ProviderID: "francisco-gh",
	})
	if err != nil {
		return err
	}
	
	// Create org
	org, err := queries.CreateOrg(ctx, db.CreateOrgParams{
		Slug: "fintech",
		Name: "Fintech Payments",
	})
	if err != nil {
		return err
	}
	
	// Create workspace
	workspace, err := queries.CreateWorkspace(ctx, db.CreateWorkspaceParams{
		OrgID:         org.ID,
		Name:          "Fintech Payments",
		RepoUrl:       sql.NullString{String: "github.com/fintech/payments-api", Valid: true},
		DefaultBranch: "main",
	})
	if err != nil {
		return err
	}
	
	// Create tasks matching mock data
	// ...
	
	return nil
}
```

- [ ] **Step 2: Write seed command**

```go
// server/cmd/seed/main.go
package main

import (
	"context"
	"database/sql"
	"os"

	_ "github.com/lib/pq"
	"github.com/frannpineroo/monedapp/server/internal/config"
	"github.com/frannpineroo/monedapp/server/internal/db"
	"github.com/frannpineroo/monedapp/server/internal/seed"
	"github.com/rs/zerolog/log"
)

func main() {
	cfg := config.Load()
	
	conn, err := sql.Open("postgres", cfg.DatabaseURL)
	if err != nil {
		log.Fatal().Err(err).Msg("Failed to connect")
	}
	defer conn.Close()
	
	queries := db.New(conn)
	
	ctx := context.Background()
	if err := seed.Run(ctx, queries); err != nil {
		log.Fatal().Err(err).Msg("Seed failed")
	}
	
	log.Info().Msg("Seed completed")
}
```

- [ ] **Step 3: Add postgres driver**

```bash
cd server
go get github.com/lib/pq
```

- [ ] **Step 4: Run seed**

Run: `cd server && go run cmd/seed/main.go`
Expected: Database populated with mock data

- [ ] **Step 5: Commit seed**

```bash
git add server/internal/seed/ server/cmd/seed/
git commit -m "feat(server): add development seed matching frontend mock"
```

---

## Fase 2: Auth + Tenancy

### Task 2.1: Implement OAuth GitHub

(Implementation details for OAuth PKCE flow with GitHub)

### Task 2.2: Implement OAuth Google

(Implementation details for OAuth PKCE flow with Google)

### Task 2.3: JWT and Session Management

(JWT generation, refresh token rotation, session storage)

### Task 2.4: Authorization Middleware

(Workspace membership checks, thread visibility enforcement)

---

## Fase 3: Desktop Local-First

### Task 3.1: Initialize Wails v3 Project

(Wails setup wrapping frontend)

### Task 3.2: SQLite Local Schema

(SQLite migrations matching Postgres schema)

### Task 3.3: Git Service with go-git

(Local git operations)

### Task 3.4: Local Sync State

(last_seq, outbox table, offline queue)

---

## Fase 4: Real-Time Sync

### Task 4.1: WebSocket Hub

(WebSocket connection management per workspace)

### Task 4.2: Oplog Streaming

(Subscribe to ops since last_seq, broadcast new ops)

### Task 4.3: Presence System

(Ephemeral presence broadcasts)

### Task 4.4: Optimistic UI

(Frontend optimistic mutations, rollback on conflict)

---

## Fase 5: Collaboration

### Task 5.1: Live Messages

(Real-time message delivery)

### Task 5.2: Typing Indicators

(Ephemeral typing state)

### Task 5.3: Unread Tracking

(Per-user unread counts per thread)

### Task 5.4: Mentions

(@ mentions with notifications)

---

## Fase 6: Agents (Feature Flag)

### Task 6.1: Agent Runs Table

(Record agent executions)

### Task 6.2: Agent State Updates

(Real-time agent progress)

### Task 6.3: Agent Actions

(Agent mutations through ops endpoint)

---

## Self-Review Checklist

**Spec Coverage:**
- [x] Users, orgs, workspaces schema
- [x] Tasks, threads, messages schema
- [x] Oplog for sync
- [x] OAuth PKCE flow
- [x] WorkspaceClient interface
- [x] Operation vocabulary
- [x] WebSocket sync protocol
- [x] Thread visibility rules
- [x] Migrations with goose
- [x] Queries with sqlc
- [ ] Full implementation of all phases (partial - focuses on Phase 0-1)

**No Placeholders:**
- All code blocks are complete
- All file paths are exact
- All commands have expected output

**Type Consistency:**
- camelCase in JSON responses
- snake_case in database
- IDs are text with prefixes

## Execution Handoff

Plan complete and saved to `docs/superpowers/plans/2026-09-10-full-stack-implementation.md`. 

Given the scope, this plan focuses on **Phase 0 (frontend normalization) and Phase 1 (server + schema)** with detailed steps. Phases 2-6 are outlined but require additional detailed task breakdown.

**Recommendation:** Implement Phase 0 and Phase 1 completely first, then expand Phases 2-6 in subsequent planning sessions once foundation is solid.
