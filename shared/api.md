# API Specification

Normative REST API for teamup server. All endpoints under `/v1` prefix.

## Authentication

### OAuth 2.0 PKCE Flow

Supports GitHub and Google OAuth providers.

#### POST /v1/auth/:provider/start

Start OAuth flow with PKCE.

**Request:**
```json
{
  "codeChallenge": "base64url(sha256(code_verifier))",
  "redirectUri": "http://localhost:3000/auth/callback"
}
```

**Response:**
```json
{
  "authorizationUrl": "https://github.com/login/oauth/authorize?..."
}
```

#### POST /v1/auth/:provider/callback

Exchange code for tokens.

**Request:**
```json
{
  "code": "oauth_code_from_provider",
  "codeVerifier": "random_string_from_start",
  "redirectUri": "http://localhost:3000/auth/callback"
}
```

**Response:**
```json
{
  "accessToken": "jwt_access_token",
  "refreshToken": "opaque_refresh_token",
  "expiresIn": 3600,
  "user": {
    "id": "usr_...",
    "email": "user@example.com",
    "name": "User Name",
    "avatarUrl": "https://..."
  }
}
```

**Access Token**: JWT, 1 hour expiry, contains `sub` (user_id), `iat`, `exp`.

**Refresh Token**: Opaque, 30-day expiry, single-use (rotates on refresh).

#### POST /v1/auth/refresh

Refresh access token.

**Request:**
```json
{
  "refreshToken": "current_refresh_token"
}
```

**Response:** Same as callback.

**Errors:**
- `401 invalid_token`: Refresh token invalid/expired
- `401 token_reused`: Refresh token already used (invalidates session)

#### POST /v1/auth/logout

Invalidate current session.

**Headers:** `Authorization: Bearer <access_token>`

**Response:** `204 No Content`

### Authorization

All authenticated endpoints require:

```
Authorization: Bearer <access_token>
```

**Errors:**
- `401 unauthorized`: Missing/invalid token
- `403 forbidden`: Valid token, insufficient permissions

## Workspace API

### GET /v1/workspaces

List user's workspaces.

**Response:**
```json
{
  "workspaces": [
    {
      "id": "ws_...",
      "name": "My Workspace",
      "repoUrl": "github.com/user/repo",
      "defaultBranch": "main",
      "role": "admin"
    }
  ]
}
```

### GET /v1/workspaces/:id

Get workspace snapshot.

**Response:**
```json
{
  "workspace": {
    "id": "ws_...",
    "name": "My Workspace",
    "repoUrl": "github.com/user/repo",
    "defaultBranch": "main",
    "members": [...],
    "tasks": [...],
    "agents": [...],
    "pullRequests": [...],
    "license": {
      "kind": "standard"
    }
  },
  "seq": 12345
}
```

`seq`: Current oplog sequence number for sync.

### GET /v1/workspaces/:id/threads/:threadId/messages

Get thread messages with visibility check.

**Query params:**
- `limit` (default 50, max 100)
- `before` (message ID for pagination)

**Response:**
```json
{
  "messages": [
    {
      "id": "msg_...",
      "authorId": "usr_...",
      "authorKind": "human",
      "body": "Message text",
      "createdAt": "2026-09-10T20:35:00Z"
    }
  ],
  "hasMore": false
}
```

**Errors:**
- `404 not_found`: Thread doesn't exist
- `403 forbidden`: User cannot access private/shared thread

## Mutations

### POST /v1/workspaces/:id/ops

Apply operations (mutations) to workspace.

**Request:**
```json
{
  "ops": [
    {
      "type": "createTask",
      "data": {
        "title": "New task",
        "description": "Task description"
      },
      "clientId": "client_generated_uuid"
    },
    {
      "type": "updateTask",
      "data": {
        "id": "task_...",
        "status": "in_progress"
      },
      "clientId": "client_generated_uuid"
    }
  ]
}
```

**Response:**
```json
{
  "results": [
    {
      "clientId": "client_generated_uuid",
      "seq": 12346,
      "recordId": "task_abc123"
    },
    {
      "clientId": "client_generated_uuid",
      "seq": 12347,
      "recordId": "task_..."
    }
  ]
}
```

**Idempotency**: `clientId` ensures ops applied once. Server returns existing `seq` if `clientId` seen before.

### Operation Vocabulary

All mutations go through `/ops` endpoint with typed operations:

#### Task Operations

```typescript
// createTask
{
  type: "createTask",
  data: {
    title: string
    description?: string
    assigneeIds?: string[] // user or agent IDs
  }
}

// updateTask
{
  type: "updateTask",
  data: {
    id: string
    title?: string
    description?: string
    status?: "backlog" | "in_progress" | "review" | "completed"
    progress?: number // 0-100
    branch?: string
  }
}

// assignTask
{
  type: "assignTask",
  data: {
    taskId: string
    memberId: string // user or agent ID
    memberKind: "human" | "agent"
  }
}

// addTaskFile
{
  type: "addTaskFile",
  data: {
    taskId: string
    filePath: string
  }
}
```

#### Message Operations

```typescript
// sendMessage
{
  type: "sendMessage",
  data: {
    threadId: string
    body: string
  }
}
```

#### Agent Operations

```typescript
// startAgent
{
  type: "startAgent",
  data: {
    agentId: string
    taskId?: string
  }
}

// updateAgentState
{
  type: "updateAgentState",
  data: {
    agentId: string
    state: "active" | "idle" | "working" | "paused" | "review"
    activity: string
    progress?: number
  }
}
```

#### PR Operations

```typescript
// recordPR
{
  type: "recordPR",
  data: {
    number: number
    title: string
    state: "open" | "draft" | "merged" | "closed"
    taskId?: string
  }
}
```

## Sync (Fase 4)

### WebSocket /v1/workspaces/:id/sync

Establish sync connection for real-time updates.

**Upgrade:** `Authorization: Bearer <token>`

**Client → Server messages:**

```json
{
  "type": "subscribe",
  "lastSeq": 12345
}
```

Server sends all ops since `lastSeq`.

```json
{
  "type": "ping"
}
```

**Server → Client messages:**

```json
{
  "type": "op",
  "seq": 12346,
  "op": {
    "type": "updateTask",
    "data": {...},
    "authorId": "usr_...",
    "timestamp": "2026-09-10T20:35:00Z"
  }
}
```

```json
{
  "type": "presence",
  "members": [
    {
      "userId": "usr_...",
      "state": "active",
      "activity": "Editing file.ts",
      "currentTaskId": "task_..."
    }
  ]
}
```

```json
{
  "type": "pong"
}
```

**Presence**: Ephemeral, not persisted. Sent every 10s, cleared after 30s idle.

## WorkspaceClient Interface

Frontend uses unified client interface (mock or HTTP).

```typescript
interface WorkspaceClient {
  // Auth
  login(provider: 'github' | 'google'): Promise<void>
  logout(): Promise<void>
  getCurrentUser(): Promise<User | null>
  
  // Workspaces
  listWorkspaces(): Promise<Workspace[]>
  getWorkspace(id: string): Promise<{workspace: Workspace, seq: number}>
  
  // Threads
  getThreadMessages(
    workspaceId: string,
    threadId: string,
    options?: {limit?: number, before?: string}
  ): Promise<{messages: Message[], hasMore: boolean}>
  
  // Mutations
  applyOps(
    workspaceId: string,
    ops: Operation[]
  ): Promise<{results: OpResult[]}>
  
  // Sync (desktop only)
  connect(workspaceId: string): Promise<SyncConnection>
}

interface SyncConnection {
  on(event: 'op', handler: (op: OpEvent) => void): void
  on(event: 'presence', handler: (members: PresenceMember[]) => void): void
  send(message: ClientMessage): void
  close(): void
}

interface Operation {
  type: string
  data: Record<string, any>
  clientId: string
}

interface OpResult {
  clientId: string
  seq: number
  recordId?: string
  error?: string
}
```

## Error Codes

**Standard HTTP codes:**
- `200 OK`: Success
- `201 Created`: Resource created
- `204 No Content`: Success, no body
- `400 Bad Request`: Invalid input
- `401 Unauthorized`: Missing/invalid auth
- `403 Forbidden`: Insufficient permissions
- `404 Not Found`: Resource not found
- `409 Conflict`: Resource conflict
- `422 Unprocessable Entity`: Validation failed
- `500 Internal Server Error`: Server error

**Error response format:**
```json
{
  "error": {
    "code": "error_code",
    "message": "Human readable message",
    "details": {}
  }
}
```

**Error codes:**
- `invalid_token`
- `token_expired`
- `token_reused`
- `not_found`
- `forbidden`
- `validation_failed`
- `workspace_not_found`
- `thread_not_found`
- `insufficient_license`

## Request/Response Format

- **Content-Type**: `application/json`
- **Charset**: UTF-8
- **JSON keys**: camelCase
- **Timestamps**: ISO 8601 with timezone (`2026-09-10T20:35:00Z`)
- **IDs**: Opaque strings with prefix (e.g., `usr_`, `ws_`, `task_`)

## Rate Limiting

- **Standard**: 100 req/min per user
- **Mutations**: 30 ops/min per workspace
- **WebSocket**: 1 connection per workspace per client

**Headers:**
```
X-RateLimit-Limit: 100
X-RateLimit-Remaining: 87
X-RateLimit-Reset: 1694381400
```

**Error:**
```
429 Too Many Requests
Retry-After: 45
```

## Health Check

### GET /health

Public endpoint.

**Response:**
```json
{
  "status": "ok",
  "version": "0.1.0",
  "timestamp": "2026-09-10T20:35:00Z"
}
```
