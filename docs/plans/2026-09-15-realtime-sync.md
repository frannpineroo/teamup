# Real-time sync Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Expose snapshot, oplog catch-up, mutations and the WebSocket stream on the Go server so a second client can sync without polling.

**Architecture:** One write path. `ops.ApplyBatch` validates, authorizes, mutates and derives events inside `store.Apply`. HTTP `POST /mutations` and WS `mutate` both call it; after commit the hub broadcasts viewer-filtered ops. Snapshot stays `store.Snapshot`. Catch-up walks `ListOps` and drops ops the viewer cannot see. Presence and typing live only in hub memory.

**Tech Stack:** Go 1.27, chi, `github.com/coder/websocket`, existing `store.Store` / memstore / pgstore. No frontend changes.

**Binding spec:** [`docs/specs/realtime-sync.md`](../specs/realtime-sync.md). Protocol shapes: [`shared/api.md`](../../shared/api.md), [`shared/entities.md`](../../shared/entities.md).

## Global Constraints

- Backend only. Do not edit `frontend/`.
- Do not trim the oplog. Runtime `OldestSeq` stays 0. Resync is tested by injecting a low-water mark.
- `actorID` / `actorKind` on writes come from the JWT, never from the op body.
- `entityType` is `op.Op.EntityType()`. Ignore a client-supplied value.
- `id` is required and is the idempotency key.
- Filter thread/message ops with `domain.CanSeeThread`. Task, checklist, review and `agent.run` ops are visible to every workspace member.
- Error codes: the closed set in `server/internal/api/respond.go` (`bad_request`, `unauthorized`, `forbidden`, `not_found`, `conflict`, `rate_limited`, `internal`).
- `memstore` and `pgstore` must keep passing `storetest`. Prefer not to change `store.Store`.
- One local commit per task. Do not add work outside the task.
- Tests: `cd server && go test ./...` (set `TEAMUP_TEST_DB_URL` from `.env` when running pgstore tests; never paste the secret).
- Seed workspace `fintech-payments`, member `francisco` (`seed.DefaultUserID`). API tests already call `seed.Run` in `newHarness`.

## File structure

| Path | Responsibility |
| --- | --- |
| `server/internal/ops/ops.go` | `ApplyBatch`, sentinels, membership check |
| `server/internal/ops/apply.go` | kind dispatch |
| `server/internal/ops/task.go` | task.* and checklist.* and `review.decide` |
| `server/internal/ops/thread.go` | thread.* including `thread.read` |
| `server/internal/ops/message.go` | `message.create` / `message.update` |
| `server/internal/ops/agent.go` | `agent.run.start` / `agent.run.update` (persist only) |
| `server/internal/ops/events.go` | `deriveEvent` |
| `server/internal/ops/visible.go` | `VisibleOps` (per-viewer filter over a raw page) |
| `server/internal/ops/*_test.go` | package tests |
| `server/internal/ws/hub.go` | Hub, Room, presence TTL, ping, broadcast |
| `server/internal/api/workspace.go` | GET snapshot, GET ops, POST mutations |
| `server/internal/api/stream.go` | query JWT, WS upgrade, hello loop |
| `server/internal/api/server.go` | routes, optional `Hub`, REST timeout wrapper |
| `server/cmd/server/main.go` | `ReadTimeout`/`WriteTimeout` = 0 |
| `shared/api.md` | one sentence: ops/stream are viewer-filtered |
| `docs/ROADMAP.md` | status when 4.8 lands |

---

### Task 1: GET snapshot

**Files:**
- Create: `server/internal/api/workspace.go`
- Modify: `server/internal/api/server.go` (authenticated group + package comment)
- Test: `server/internal/api/workspace_test.go`

**Interfaces:**
- Consumes: `store.Snapshot(ctx, workspaceID, viewerID)`, `store.GetWorkspace`, `store.GetWorkspaceMembership`, `claimsFrom(r).UserID()`, existing `writeJSON` / `writeError` / `storeError`.
- Produces: `GET /v1/workspaces/{id}/snapshot` behind `s.authenticate`. Helper `workspaceAccess(r, id) (viewerID string, ok bool)` that writes 404/403 and returns false.

- [ ] **Step 1: Write the failing tests**

Create `server/internal/api/workspace_test.go` in package `api_test`. Reuse `newHarness` / `tokenFor` from `api_test.go` (same package).

```go
package api_test

import (
	"testing"

	"github.com/frannpineroo/teamup/server/internal/seed"
)

func TestSnapshotRequiresAuth(t *testing.T) {
	h := newHarness(t, false)
	res := h.do("GET", "/v1/workspaces/"+seed.WorkspaceID+"/snapshot", "", nil)
	if res.status != 401 || errorCode(res) != "unauthorized" {
		t.Fatalf("got %d %v", res.status, res.body)
	}
}

func TestSnapshotForbiddenIfNotMember(t *testing.T) {
	h := newHarness(t, false)
	tok := h.tokenFor("stranger")
	res := h.do("GET", "/v1/workspaces/"+seed.WorkspaceID+"/snapshot", tok, nil)
	if res.status != 403 || errorCode(res) != "forbidden" {
		t.Fatalf("got %d %v", res.status, res.body)
	}
}

func TestSnapshotNotFound(t *testing.T) {
	h := newHarness(t, false)
	tok := h.tokenFor(seed.DefaultUserID)
	res := h.do("GET", "/v1/workspaces/no-such/snapshot", tok, nil)
	if res.status != 404 || errorCode(res) != "not_found" {
		t.Fatalf("got %d %v", res.status, res.body)
	}
}

func TestSnapshotOK(t *testing.T) {
	h := newHarness(t, false)
	tok := h.tokenFor(seed.DefaultUserID)
	res := h.expect(h.do("GET", "/v1/workspaces/"+seed.WorkspaceID+"/snapshot", tok, nil), 200)
	ws, _ := res.body["workspace"].(map[string]any)
	if ws["id"] != seed.WorkspaceID {
		t.Fatalf("workspace = %v", res.body["workspace"])
	}
	if _, ok := res.body["seq"]; !ok {
		t.Fatal("missing seq")
	}
}
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd server && go test ./internal/api -run TestSnapshot -count=1`

Expected: FAIL, 404 `route not found` (or compile error if the file is the only change).

- [ ] **Step 3: Implement**

In `server.go` package comment, replace “Workspace data and sync endpoints are added by later phases” with “Workspace snapshot is served here; mutations and the stream land in later cortes.”

Inside the authenticated chi group:

```go
r.Get("/workspaces/{id}/snapshot", s.handleSnapshot)
```

`workspace.go`:

```go
func (s *Server) workspaceAccess(w http.ResponseWriter, r *http.Request, workspaceID string) (viewerID string, ok bool) {
	viewerID = claimsFrom(r).UserID()
	_, err := s.store.GetWorkspace(r.Context(), workspaceID)
	if err != nil {
		s.storeError(w, r, err, "workspace not found", "")
		return "", false
	}
	if _, err := s.store.GetWorkspaceMembership(r.Context(), workspaceID, viewerID); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusForbidden, CodeForbidden, "not a member of this workspace")
			return "", false
		}
		s.internal(w, r, err)
		return "", false
	}
	return viewerID, true
}

func (s *Server) handleSnapshot(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	viewerID, ok := s.workspaceAccess(w, r, id)
	if !ok {
		return
	}
	snap, err := s.store.Snapshot(r.Context(), id, viewerID)
	if err != nil {
		s.internal(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, snap)
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd server && go test ./internal/api -run TestSnapshot -count=1`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/internal/api/workspace.go server/internal/api/workspace_test.go server/internal/api/server.go
git commit -m "$(cat <<'EOF'
feat(server): GET workspace snapshot

EOF
)"
```

---

### Task 2: ApplyBatch + task / checklist / review

**Files:**
- Create: `server/internal/ops/ops.go`, `apply.go`, `task.go`, `events.go`, `ops_test.go`
- Test: `server/internal/ops/ops_test.go`

**Interfaces:**
- Consumes: `store.Store.Apply`, `store.Tx` (`OpByID`, `AppendOp`, `AppendEvent`, `WorkspaceRole`, `GetTask`, `PutTask`, `NextTaskSeq`, `PutTaskAssignee`, `DeleteTaskAssignee`, `PutTaskFile`, `DeleteTaskFile`, `GetChecklistItem`, `PutChecklistItem`, `DeleteChecklistItem`, `CountChecklistItems`, `PutReviewDecision`, `ActorExists`, `ActorName`).
- Produces:

```go
package ops

var (
	ErrInvalid   = errors.New("ops: invalid")
	ErrForbidden = errors.New("ops: forbidden")
	ErrNotMember = errors.New("ops: not a workspace member")
)

func ApplyBatch(ctx context.Context, st store.Store, workspaceID, actorID string, actorKind domain.ActorKind, clientID string, ops []domain.Op) (applied []domain.Op, headSeq int64, err error)
```

`errors.Is` must work (`fmt.Errorf("%w: ...", ErrInvalid)`).

Kinds in this task: `task.create`, `task.update`, `task.assign`, `task.unassign`, `task.file.add`, `task.file.remove`, `checklist.add`, `checklist.update`, `checklist.remove`, `review.decide`. Any other kind → `ErrInvalid`.

Events (same Tx, mirror `frontend/src/domain/apply.ts` `deriveEvent`):

| Op | Verb | When |
| --- | --- | --- |
| `task.create` | `task.create` | always |
| `task.update` | `task.update` | status or title change |
| `task.assign` | `task.assign` | always |
| `review.decide` | `file.reviewed` | always |

- [ ] **Step 1: Write the failing tests**

`ops_test.go`. Helper builds a seeded memstore. Cover at least:

1. `task.create` as `francisco` inserts a task, assigns seq, writes an event, `HeadSeq` advances.
2. Same `id` a second time returns the original op and does not duplicate the task (`GetTask` still one row / snapshot count).
3. Non-member actor → `ErrNotMember`.
4. Unknown kind → `ErrInvalid`.
5. Batch of `task.create` + invalid op rolls back (neither task exists).
6. `review.decide` writes a decision and a `file.reviewed` event.

Sketch for (1):

```go
func TestApplyTaskCreate(t *testing.T) {
	st := memstore.New()
	if err := seed.Run(context.Background(), st, time.Now()); err != nil {
		t.Fatal(err)
	}
	op := domain.Op{
		ID: "op-task-1", Op: domain.OpTaskCreate, EntityID: "task-new",
		Payload: json.RawMessage(`{"title":"New card"}`),
	}
	applied, seq, err := ops.ApplyBatch(context.Background(), st, seed.WorkspaceID,
		seed.DefaultUserID, domain.ActorUser, "web", []domain.Op{op})
	if err != nil {
		t.Fatal(err)
	}
	if seq < 1 || len(applied) != 1 || applied[0].Seq != seq {
		t.Fatalf("applied=%v seq=%d", applied, seq)
	}
	if applied[0].EntityType != "task" || applied[0].ActorID != seed.DefaultUserID {
		t.Fatalf("got %+v", applied[0])
	}
	got, err := st.Snapshot(context.Background(), seed.WorkspaceID, seed.DefaultUserID)
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, tsk := range got.Tasks {
		if tsk.ID == "task-new" && tsk.Title == "New card" {
			found = true
		}
	}
	if !found {
		t.Fatal("task not in snapshot")
	}
}
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd server && go test ./internal/ops -count=1`

Expected: FAIL (`ops` package does not exist).

- [ ] **Step 3: Implement**

`ApplyBatch`:

1. `GetWorkspace`; not found → wrap `store.ErrNotFound`.
2. `WorkspaceRole` / membership via `GetWorkspaceMembership` on the store (outside Tx is fine for the gate; re-check inside Tx if easier). Not a member → `ErrNotMember`.
3. `st.Apply(ctx, workspaceID, func(ctx, tx) error { ... })`.
4. For each input op: require non-empty `ID` and `Valid()` kind in this task’s set. `OpByID` hit → append the stored op to `applied`, continue. Miss → set `ActorID`, `ActorKind`, `ClientID`, `EntityType`, `At` (now), dispatch, `AppendOp`, `deriveEvent` + `AppendEvent` if non-nil, append to `applied`.
5. After the Tx, `HeadSeq`. On Tx error return it (rollback).

`task.create` payload JSON: `title` required; optional `description`, `status`, `branch`, `assigneeIds`. `NextTaskSeq`, `PutTask` with `CreatedBy=actorID`, `PutTaskAssignee` for each assignee after `ActorExists`.

`task.update`: LWW per field present in payload (`title`, `description`, `status`, `progress`, `branch`). Missing task → `ErrInvalid`.

`task.assign` / `unassign`: payload `actorId` (+ `actorKind` on assign).

`task.file.add` / `remove`: payload `filePath`.

`checklist.add`: payload `taskId`, `text`, optional `position`; entity id is the item id. `checklist.update` / `remove` target `entityId`.

`review.decide`: payload `filePath`, `commitSha`, `decision`, optional `note`. `PutReviewDecision`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd server && go test ./internal/ops ./internal/store/... -count=1`

Expected: PASS. `storetest` still green.

- [ ] **Step 5: Commit**

```bash
git add server/internal/ops
git commit -m "$(cat <<'EOF'
feat(server): ApplyBatch for task, checklist and review ops

EOF
)"
```

---

### Task 3: Remaining AllOpKinds

**Files:**
- Create: `server/internal/ops/thread.go`, `message.go`, `agent.go`
- Modify: `server/internal/ops/apply.go`, `ops_test.go`

**Interfaces:**
- Consumes: `ApplyBatch` from Task 2; Tx thread/message/agent-run methods.
- Produces: every value in `domain.AllOpKinds` handled. Unknown string still `ErrInvalid`.

Handlers (payloads from `frontend/src/domain/ops.ts` / `shared/api.md`):

| Kind | Payload | Tx |
| --- | --- | --- |
| `thread.create` | `kind`, `visibility`, optional `subjectId`, `title`, `participantIds`, `agentId`, `model`, `branch` | `PutThread`; `PutThreadParticipant` for actor + `participantIds`; optional `PutChatConfig` |
| `thread.update` | `title?`, `visibility?` | `GetThread`, `CanSeeThread`, `PutThread` |
| `thread.participant.add` | `actorId`, `actorKind`, `role?` | `CanSeeThread`, `PutThreadParticipant` |
| `thread.participant.remove` | `actorId` | `CanSeeThread`, `DeleteThreadParticipant` |
| `thread.context.add` | `kind`, `value` | `PutThreadContext` |
| `thread.context.remove` | `kind`, `value` | `DeleteThreadContext` |
| `thread.config.update` | `agentId?`, `model?`, `branch?` | `GetChatConfig`/`PutChatConfig` |
| `thread.read` | `lastReadAt` | `PutThreadRead` for the JWT user |
| `message.create` | `threadId`, `body`, `authorKind?` | `CanSeeThread`, `PutMessage` (`ID=entityId`) |
| `message.update` | `body` | `GetMessage`, `CanSeeThread` on its thread, `PutMessage` (`EditedAt=now`) |
| `agent.run.start` | `agentId`, `taskId?`, `threadId?` | `ActorExists` agent, `PutAgentRun` status running — **no subprocess** |
| `agent.run.update` | `status`, `error?` | `GetAgentRun`, `PutAgentRun` |

Thread/message ops: load thread, `store.ViewerFor` + participant lookup, `domain.CanSeeThread`. Fail → `ErrForbidden`.

No activity events for conversation ops. `agent.run.start` still derives the event from Task 2’s `events.go` table.

- [ ] **Step 1: Write the failing tests**

Add:

1. Table test: for each `domain.AllOpKinds`, `ApplyBatch` with a minimal valid payload as `francisco` returns err == nil (construct fixtures: create thread first when the kind needs an existing thread, etc.).
2. `message.create` on a `visibility=org` thread succeeds; a second user who is a member sees it via snapshot.
3. `thread.create` with `visibility` that is not `org`/`team` (use a private/participant-only value from `domain`) + `message.create` as `francisco`; apply as `martin` if he is not a participant → `ErrForbidden`.
4. `agent.run.start` persists `GetAgentRun`; no extra goroutines.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd server && go test ./internal/ops -count=1`

Expected: FAIL on unknown kinds / missing handlers.

- [ ] **Step 3: Implement the handlers listed in the table.** Wire them in `apply.go`. Keep `ApplyBatch` signature unchanged.

- [ ] **Step 4: Run tests**

Run: `cd server && go test ./internal/ops ./internal/store/... -count=1`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/internal/ops
git commit -m "$(cat <<'EOF'
feat(server): apply the rest of the op vocabulary

EOF
)"
```

---

### Task 4: GET ops + POST mutations

**Files:**
- Create: `server/internal/ops/visible.go`
- Modify: `server/internal/api/workspace.go`, `server.go`, `workspace_test.go`
- Optional: `server/internal/api/server.go` `Deps.Hub` as `ops` broadcaster interface defined in this task

**Interfaces:**
- Consumes: `ops.ApplyBatch`, `store.ListOps`, `store.HeadSeq`, `workspaceAccess`.
- Produces:

```go
// VisibleOps keeps ops the viewer may see, in seq order.
func VisibleOps(ctx context.Context, st store.Store, workspaceID, viewerID string, ops []domain.Op) ([]domain.Op, error)
```

HTTP:

- `GET /v1/workspaces/{id}/ops?since=&limit=` → `{ "ops": [...], "seq": <head>, "hasMore": bool }`
- `POST /v1/workspaces/{id}/mutations` body `{ "clientId": "...", "ops": [ ... ] }` → `{ "applied": [...], "seq": n }`

Walk raw `ListOps` pages until `len(visible) == limit` or the raw log is exhausted. Default limit 500, max 2000, `since` default 0.

Define in `api`:

```go
type Broadcaster interface {
	Broadcast(workspaceID string, ops []domain.Op)
}
```

`Server` holds `hub Broadcaster` (nil-ok). After a successful mutations apply, if `s.hub != nil` call `Broadcast`. Tests may inject a recorder. Real hub is Task 5.

Map `ops.ErrNotMember`/`ErrForbidden` → 403, `ErrInvalid` → 400, `store.ErrNotFound` → 404.

- [ ] **Step 1: Write the failing tests** in `workspace_test.go`

1. `POST mutations` `task.create` as `francisco` with `clientId: "web"` → 200, `applied[0].seq` set, snapshot contains the task.
2. Repeat same `id` → 200, same seq, still one task.
3. `GET ops?since=0` as `francisco` includes that op.
4. Private thread: `francisco` creates a non-`org`/non-`team` thread and a message; `martin` GET ops must not include those ops; `francisco` must.
5. POST without token → 401.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd server && go test ./internal/api -run 'TestMutations|TestListOps' -count=1`

Expected: FAIL (route not found).

- [ ] **Step 3: Implement `VisibleOps`, handlers, routes**

```go
r.Get("/workspaces/{id}/ops", s.handleListOps)
r.Post("/workspaces/{id}/mutations", s.handleMutations)
```

`handleMutations` decodes JSON, requires `clientId`, calls `ops.ApplyBatch`, writes `{applied, seq}`, then `s.hub.Broadcast` with the **unfiltered** applied ops (the hub filters per connection in Task 5; a nil hub no-ops).

- [ ] **Step 4: Run tests**

Run: `cd server && go test ./internal/api ./internal/ops -count=1`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/internal/ops/visible.go server/internal/api/workspace.go server/internal/api/workspace_test.go server/internal/api/server.go
git commit -m "$(cat <<'EOF'
feat(server): HTTP ops catch-up and mutations

EOF
)"
```

---

### Task 5: WebSocket hub (hello, mutate, ack, echo, ping, timeouts)

**Files:**
- Create: `server/internal/ws/hub.go`, `server/internal/ws/hub_test.go`, `server/internal/api/stream.go`
- Modify: `server/internal/api/server.go`, `server/cmd/server/main.go`, `server/go.mod`

**Interfaces:**
- Consumes: `ops.ApplyBatch`, `ops.VisibleOps`, `store.HeadSeq`, `store.OldestSeq`, `store.ListOps`, `TokenIssuer.Verify`.
- Produces:

```go
package ws

type Hub struct { /* rooms map[string]*Room; store; tokens not required if API verifies first */ }

func New(st store.Store) *Hub
func (h *Hub) Broadcast(workspaceID string, ops []domain.Op)
func (h *Hub) Run(ctx context.Context, c *websocket.Conn, workspaceID, userID, clientID string, lastSeq int64) error
```

`Hub` implements `api.Broadcaster`.

Library: `github.com/coder/websocket`.

Frames (JSON, `shared/api.md`):

Client → server: `hello` `{type, clientId, lastSeq}`, `mutate` `{type, ops}`, `ping`.

Server → client: `welcome` `{type, seq, presence, missed}`, `ops` `{type, ops, seq}`, `ack` `{type, opIds, seq}`, `error` `{type, code, message, opIds}`, `pong`.

This task: `hello` with `lastSeq == head` → `welcome` `missed: false`, then live `mutate` from this socket and from HTTP `POST /mutations` both echo `ops` to the socket (including originator). `ack` after a successful WS mutate. Ping from client → `pong`. Server also sends ping every 20s.

Timeouts in `cmd/server/main.go`:

```go
ReadHeaderTimeout: 10 * time.Second,
ReadTimeout:       0,
WriteTimeout:      0,
IdleTimeout:       120 * time.Second,
```

REST still bounded: wrap the chi mux **except** `/v1/workspaces/{id}/stream` with `http.TimeoutHandler(..., 30*time.Second, ...)`.

Query auth in `stream.go`: read `accessToken`, `tokens.Verify`, then `workspaceAccess` equivalent (404/403 via WS close or HTTP error **before** upgrade). Prefer HTTP 401/403/404 before `websocket.Accept` so browsers see the status.

- [ ] **Step 1: Add the module and failing test**

Run: `cd server && go get github.com/coder/websocket`

Test `TestStreamEchoesHTTPMutation` in `hub_test.go` or `stream_test.go`:

1. `httptest.NewServer` with hub wired into `api.New` (extend `Deps` with `Hub *ws.Hub`).
2. Dial `ws://.../v1/workspaces/fintech-payments/stream?accessToken=<jwt>`.
3. Send `hello` `{ "type":"hello", "clientId":"web", "lastSeq": <snapshot seq> }`.
4. Read `welcome`.
5. HTTP POST mutations `task.create`.
6. Read an `ops` frame containing that op.
7. Close.

Also `TestStreamLivesPast35s`: hello, then `time.Sleep(36s)`, send ping, expect pong. Mark `t.Parallel` only if it will not wreck CI; keep it in this package. If 36s is too slow for unit default, use `testing.Short()` skip with a comment that `go test -count=1 ./internal/api -run TestStreamLivesPast35s` is required in Task 5’s verification — **do not skip in the corte’s own run**.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd server && go test ./internal/api ./internal/ws -run 'TestStream' -count=1 -timeout 60s`

Expected: FAIL (no `/stream`).

- [ ] **Step 3: Implement hub + `handleStream` + timeouts**

`Run` loop: `websocket.Read` JSON, switch `type`. On `hello`, compute head, send welcome, then (Task 6 will fill gap; this task may send empty live). Register conn in the room. On `mutate`, `ApplyBatch` with `actorKind=user`, broadcast, write `ack`.

`Broadcast`: for each conn in the room, `VisibleOps` then write `ops` if non-empty.

- [ ] **Step 4: Run tests**

Run: `cd server && go test ./internal/api ./internal/ws ./internal/ops -count=1 -timeout 60s`

Expected: PASS, including the 35s hold.

- [ ] **Step 5: Commit**

```bash
git add server/go.mod server/go.sum server/internal/ws server/internal/api/stream.go server/internal/api/server.go server/cmd/server/main.go
git commit -m "$(cat <<'EOF'
feat(server): workspace WebSocket stream

EOF
)"
```

---

### Task 6: Catch-up missed + injected resync

**Files:**
- Modify: `server/internal/ws/hub.go`, tests
- Optional: `OldestSeq` override field on `Hub` for tests only:

```go
type Hub struct {
    OldestSeq func(ctx context.Context, workspaceID string) (int64, error) // nil → store.OldestSeq
}
```

**Interfaces:**
- Consumes: `ListOps`, `VisibleOps`, `HeadSeq`, `OldestSeq`.
- Produces: `welcome.missed`, `welcome.resync`, gap `ops` frames before live traffic.

Rules from `api.md` / the feature spec:

- If `lastSeq < oldest` → `welcome` with `resync: true`, `missed` ignored/false, **no** gap replay.
- Else if `lastSeq < head` → `welcome` `missed: true`, then one or more `ops` frames covering the visible gap, then live.
- Else → `welcome` `missed: false`.

Runtime `OldestSeq` remains 0. Tests set `hub.OldestSeq = func(...) (int64, error) { return 50, nil }` and hello `lastSeq=10`.

- [ ] **Step 1: Write the failing tests**

1. Insert several ops via `ApplyBatch`. Connect with `lastSeq=0`. Expect `missed: true` and ops frames whose seqs are a prefix of the log, then no further frames until a new mutate.
2. Inject `OldestSeq=head`. Hello `lastSeq=0`. Expect `resync: true` and no `ops` gap frames.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd server && go test ./internal/ws ./internal/api -run 'TestStreamCatchUp|TestStreamResync' -count=1`

Expected: FAIL (`resync` unused / gap not streamed).

- [ ] **Step 3: Implement hello catch-up in `Hub.Run` before the live read loop.**

- [ ] **Step 4: Run tests**

Run: `cd server && go test ./internal/ws ./internal/api ./internal/ops -count=1 -timeout 60s`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/internal/ws server/internal/api
git commit -m "$(cat <<'EOF'
feat(server): stream catch-up and resync flag

EOF
)"
```

---

### Task 7: Presence + typing transport

**Files:**
- Modify: `server/internal/ws/hub.go`, tests
- Optional: `server/internal/domain` Presence already exists

**Interfaces:**
- Consumes: `domain.Presence`.
- Produces: in-memory `map[actorID]Presence` on the room.

Client frames: `presence` `{type, state, activity, currentTaskId?, filePath?, progress?}`, `typing` `{type, threadId}`.

Server frames: `presence` `{type, entries}`, `typing` `{type, threadId, actorId}`.

Rules: heartbeat expected every 5s (client); expire 15s after `updatedAt`. `welcome.presence` is the current non-expired map. Never `AppendOp` / never SQL. Typing: fan-out to other conns in the room (include or exclude sender — spec allows fan-out; include sender if simpler). Do not persist typing.

- [ ] **Step 1: Write the failing tests**

1. Two connections. A sends presence. B receives `presence` with A’s `actorId`.
2. After 16s without a heartbeat (advance hub clock via `Hub.Now func() time.Time` rather than sleeping 16s), B receives an expiry (either empty entries for that actor or a presence frame without A). Prefer a fake clock.
3. A sends `typing`. B receives `{type:"typing", threadId, actorId: francisco}`.
4. After presence, `ListOps` / Postgres: no new oplog rows (`HeadSeq` unchanged). Use memstore `HeadSeq` before/after.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd server && go test ./internal/ws -run 'TestPresence|TestTyping' -count=1`

Expected: FAIL.

- [ ] **Step 3: Implement room presence map, TTL sweep on a ticker or on read, typing broadcast.** Add `Hub.Now`.

- [ ] **Step 4: Run tests**

Run: `cd server && go test ./internal/ws ./internal/api ./internal/ops -count=1 -timeout 60s`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/internal/ws
git commit -m "$(cat <<'EOF'
feat(server): ephemeral presence and typing frames

EOF
)"
```

---

### Task 8: Rate limits, visibility leak tests, api.md, ROADMAP

**Files:**
- Modify: `server/internal/ws/hub.go` (token buckets per conn)
- Modify: `server/internal/api/workspace.go` (HTTP mutations rate limit optional; spec requires 429 on POST flood as well)
- Modify: `shared/api.md` (visibility sentence)
- Modify: `docs/ROADMAP.md` (fase 4 status)
- Test: leak + rate limit tests

**Interfaces:**
- Consumes: existing hub `Run` loop.
- Produces: per-connection 100 ops/s and 20 presence/s. Excess → WS `error` `{code:"rate_limited"}` and HTTP 429 `{error:{code:"rate_limited"}}` on POST `/mutations`.

Token bucket: 100 ops tokens, refill 100/s; 20 presence tokens, refill 20/s. Simple `time.Since` counters in 1s windows are acceptable.

- [ ] **Step 1: Write the failing tests**

1. Burst 101 `mutate` frames in one second → at least one `rate_limited` error; HeadSeq increased by ≤ 100.
2. Visibility leak (end-to-end WS): `francisco` mutates a private thread message; `martin`’s socket must not receive that op; `francisco`’s must.
3. Document test: grep is not required; the `api.md` edit is reviewed by the human/reviewer.

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd server && go test ./internal/ws ./internal/api -run 'TestRateLimit|TestStreamVisibility' -count=1`

Expected: FAIL.

- [ ] **Step 3: Implement buckets. Add to `shared/api.md` under WebSocket rules (and GET ops): catch-up and live ops use the same thread visibility rule as snapshot; task/checklist/review/`agent.run` ops are visible to every workspace member.**

Update `docs/ROADMAP.md` estado: fase 4 ✅ Hecha, Dónde `fase-4-sync` / `docs/specs/realtime-sync.md`.

- [ ] **Step 4: Full verification**

Run: `cd server && go test ./... -count=1 -timeout 120s`

Expected: PASS. If `TEAMUP_TEST_DB_URL` is set, pgstore tests run; do not print the URL.

- [ ] **Step 5: Commit**

```bash
git add server/internal/ws server/internal/api shared/api.md docs/ROADMAP.md
git commit -m "$(cat <<'EOF'
feat(server): sync rate limits and viewer-filtered ops

EOF
)"
```

---

## Self-review (spec coverage)

| Spec requirement | Task |
| --- | --- |
| GET snapshot 401/403/404/200 | 1 |
| ApplyBatch, idempotency, events, task/checklist/review | 2 |
| AllOpKinds including agent.run persist-only | 3 |
| GET ops + POST mutations + VisibleOps | 4 |
| WS hello/welcome/mutate/ack/echo/ping, timeouts | 5 |
| missed catch-up, injected resync, OldestSeq=0 runtime | 6 |
| Presence TTL, typing, no Postgres | 7 |
| Rate limits, leak test, api.md amendment, ROADMAP | 8 |
| No frontend / no oplog trim / no git HTTP | all (out of scope) |
| storetest still passes | 2–8 commands |

No TBD. Signatures used later match Task 2 (`ApplyBatch`) and Task 4 (`VisibleOps`, `Broadcaster`).
