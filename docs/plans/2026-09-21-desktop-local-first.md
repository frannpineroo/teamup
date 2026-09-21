# Desktop local-first (fase 3a) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task (the human asked for inline execution in the main session, no subagents). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Wails desktop app that answers the existing `BridgeClient` contract: sign-in with PKCE, local SQLite snapshot + oplog + outbox, and a sync loop against the fase 4 server.

**Architecture:** Four Go packages under `desktop/internal/` (`localstore`, `auth`, `syncsvc`, `bridge`) plus `shell` (asset handler + JS shim) and `cmd/teamup` (Wails entry point). The Go side never applies ops: it stores the server snapshot as a JSON document, the ops after it, and an outbox; the frontend's `domain/apply.ts` stays the only client-side op implementation.

**Tech Stack:** Go 1.27, Wails v3 `v3.0.0-beta.17`, `modernc.org/sqlite` (driver name `sqlite`, no cgo), `github.com/zalando/go-keyring`, `github.com/coder/websocket`. No frontend changes.

**Spec:** [`docs/specs/desktop-local-first.md`](../specs/desktop-local-first.md). Protocol: [`shared/api.md`](../../shared/api.md), [`shared/entities.md`](../../shared/entities.md).

## Global Constraints

- Desktop only. Do not edit `frontend/` or `server/`. If the server needs a change, stop and amend the spec first.
- The bridge contract is exactly `BridgeApi` and the four `teamup:*` events in `frontend/src/client/bridgeClient.ts`.
- `teamup:status` payload `{ status, detail?, resync? }`, `status` in `offline | connecting | syncing | live | error`.
- Errors returned to the frontend carry an `api.md` code: `bad_request`, `unauthorized`, `forbidden`, `not_found`, `conflict`, `rate_limited`, `internal`. Never a raw Go error with local paths.
- The Go side never applies or folds ops. Local head = `max(snapshot.seq, max(ops.seq))`.
- Device id: generated once, stored in SQLite, sent as `deviceId` on `POST /v1/auth/token` and as `clientId` on mutations and `hello`.
- Outbox: drain only while connected, in order, batches of at most 100 ops, over `POST /v1/workspaces/{id}/mutations`.
- Backoff: exponential 1 s → 30 s, full jitter, reset after success. Clock, sleep and randomness injectable.
- Compaction threshold: more than 1000 local ops.
- Presence heartbeat: resend the last presence every 5 s while connected.
- Login loopback: `http://127.0.0.1:<ephemeral>/callback`, timeout 5 minutes, `state` compared exactly.
- Refresh token lives only in the OS keychain (service `teamup`, account = server base URL); access token only in memory.
- Server URL: `TEAMUP_SERVER_URL`, default `http://localhost:8787`.
- Tests: `cd desktop && go test ./...`; the end-to-end test is skipped under `-short`. Never print secrets.
- One local commit per task (Spanish conventional commit subject, English code docs), trailer `Co-Authored-By: Claude Opus 5 <noreply@anthropic.com>`.

## File structure

| Path | Responsibility |
| --- | --- |
| `desktop/internal/localstore/store.go` | `Store` interface and value types |
| `desktop/internal/localstore/sqlite.go` | SQLite implementation, migrations |
| `desktop/internal/auth/keychain.go` | `Keychain` interface, OS and in-memory implementations |
| `desktop/internal/auth/client.go` | `Client`: tokens, refresh, authorized `Do`, `Me`, sign-out |
| `desktop/internal/auth/pkce.go` | `SignIn`: PKCE loopback flow |
| `desktop/internal/auth/errors.go` | `HTTPError`, `ErrSignedOut` |
| `desktop/internal/syncsvc/backoff.go` | `Backoff` |
| `desktop/internal/syncsvc/workspace.go` | `Workspace`: public API (`Snapshot`, `Mutate`, `Resume`, presence, typing, `Stop`) |
| `desktop/internal/syncsvc/loop.go` | connect / read / drain loop |
| `desktop/internal/syncsvc/outbox.go` | batch drain and rejected-op isolation |
| `desktop/internal/bridge/bridge.go` | `Bridge` methods (Wails service) |
| `desktop/internal/bridge/errors.go` | `Error` with `MarshalJSON`, mapping |
| `desktop/internal/shell/shell.go` | asset handler that injects `/teamup-bridge.js` into `index.html` |
| `desktop/internal/shell/bridgeshim.go` | the JS shim defining `window.teamup` and `window.wails.Events` |
| `desktop/cmd/teamup/main.go` | Wails app, window, service registration, event emitter |
| `desktop/cmd/teamup/dist/.gitkeep` | embed target; filled by `desktop/scripts/build-frontend.sh` |
| `desktop/scripts/build-frontend.sh` | builds `frontend/` and copies `dist` into the embed target |
| `desktop/internal/e2e/e2e_test.go` | end-to-end test against the real server |

Shared test helper: `desktop/internal/fakeserver/fakeserver.go` (test support, used by `auth`, `syncsvc`, `bridge` tests): an `httptest.Server` speaking the subset of `api.md` the desktop uses, with knobs to inject failures.

---

### Task 1: localstore

**Files:**
- Create: `desktop/internal/localstore/store.go`, `desktop/internal/localstore/sqlite.go`
- Test: `desktop/internal/localstore/sqlite_test.go`

**Interfaces:**
- Produces:

```go
package localstore

type Snapshot struct {
	Seq       int64
	Body      json.RawMessage // server snapshot JSON, verbatim
	FetchedAt time.Time
}

type Op struct {
	Seq  int64
	Body json.RawMessage // server op JSON, verbatim
}

type OutboxOp struct {
	ID   string          // op id, the idempotency key
	Body json.RawMessage // op JSON as the frontend sent it
}

type Device struct{ ID, Name string }

type Store interface {
	// Device returns the device identity, creating it on first use.
	Device(ctx context.Context) (Device, error)
	Snapshot(ctx context.Context, workspaceID string) (Snapshot, bool, error)
	// ReplaceSnapshot stores s and deletes local ops with seq <= s.Seq.
	ReplaceSnapshot(ctx context.Context, workspaceID string, s Snapshot) error
	// AppendOps stores server ops; an already stored seq is ignored.
	AppendOps(ctx context.Context, workspaceID string, ops []Op) error
	OpsSince(ctx context.Context, workspaceID string, since int64) ([]Op, error)
	OpCount(ctx context.Context, workspaceID string) (int, error)
	// Head is max(snapshot seq, max op seq), 0 when nothing is stored.
	Head(ctx context.Context, workspaceID string) (int64, error)
	// Enqueue appends to the outbox in order; an already queued id is ignored.
	Enqueue(ctx context.Context, workspaceID string, ops []OutboxOp) error
	// Outbox returns up to limit queued ops in submission order; limit <= 0 means all.
	Outbox(ctx context.Context, workspaceID string, limit int) ([]OutboxOp, error)
	Dequeue(ctx context.Context, workspaceID string, ids []string) error
	Close() error
}

func OpenSQLite(path string) (*SQLite, error) // creates the file and runs migrations
```

- [ ] **Step 1: Write the failing tests** (`sqlite_test.go`, package `localstore_test`, each test opens `OpenSQLite(filepath.Join(t.TempDir(), "teamup.db"))`)

```go
func TestDeviceIsStable(t *testing.T) {
	path := filepath.Join(t.TempDir(), "teamup.db")
	s := open(t, path)
	a, err := s.Device(ctx)
	if err != nil || a.ID == "" || a.Name == "" {
		t.Fatalf("device = %+v, %v", a, err)
	}
	s.Close()
	b, _ := open(t, path).Device(ctx)
	if b != a {
		t.Fatalf("device changed across reopen: %+v -> %+v", a, b)
	}
}

func TestSnapshotAndOps(t *testing.T) {
	s := open(t, tempDB(t))
	if _, ok, _ := s.Snapshot(ctx, "ws"); ok {
		t.Fatal("empty store has a snapshot")
	}
	must(t, s.ReplaceSnapshot(ctx, "ws", localstore.Snapshot{Seq: 10, Body: json.RawMessage(`{"seq":10}`)}))
	must(t, s.AppendOps(ctx, "ws", []localstore.Op{{Seq: 11, Body: raw(`{"seq":11}`)}, {Seq: 12, Body: raw(`{"seq":12}`)}}))
	must(t, s.AppendOps(ctx, "ws", []localstore.Op{{Seq: 12, Body: raw(`{"seq":12}`)}})) // duplicate ignored
	if h, _ := s.Head(ctx, "ws"); h != 12 {
		t.Fatalf("head = %d", h)
	}
	ops, _ := s.OpsSince(ctx, "ws", 11)
	if len(ops) != 1 || ops[0].Seq != 12 {
		t.Fatalf("since 11 = %+v", ops)
	}
	must(t, s.ReplaceSnapshot(ctx, "ws", localstore.Snapshot{Seq: 11, Body: raw(`{"seq":11}`)}))
	if n, _ := s.OpCount(ctx, "ws"); n != 1 {
		t.Fatalf("ops after compaction = %d, want 1 (seq 12)", n)
	}
	if h, _ := s.Head(ctx, "other"); h != 0 {
		t.Fatal("workspaces are not isolated")
	}
}

func TestOutboxOrderAndDequeue(t *testing.T) {
	s := open(t, tempDB(t))
	must(t, s.Enqueue(ctx, "ws", []localstore.OutboxOp{{ID: "a", Body: raw(`{"id":"a"}`)}, {ID: "b", Body: raw(`{"id":"b"}`)}}))
	must(t, s.Enqueue(ctx, "ws", []localstore.OutboxOp{{ID: "c", Body: raw(`{"id":"c"}`)}, {ID: "a", Body: raw(`{"id":"a"}`)}}))
	got, _ := s.Outbox(ctx, "ws", 0)
	if ids(got) != "a,b,c" {
		t.Fatalf("outbox = %s", ids(got))
	}
	first, _ := s.Outbox(ctx, "ws", 2)
	if ids(first) != "a,b" {
		t.Fatalf("limit 2 = %s", ids(first))
	}
	must(t, s.Dequeue(ctx, "ws", []string{"a", "c"}))
	rest, _ := s.Outbox(ctx, "ws", 0)
	if ids(rest) != "b" {
		t.Fatalf("after dequeue = %s", ids(rest))
	}
}
```

- [ ] **Step 2: Run to verify failure**

Run: `cd desktop && go test ./internal/localstore -count=1`
Expected: FAIL (package does not compile: `OpenSQLite` undefined).

- [ ] **Step 3: Implement**

`sqlite.go`: `sql.Open("sqlite", path+"?_pragma=foreign_keys(1)&_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)")`, `db.SetMaxOpenConns(1)`, then migrations in a `schema_version`-guarded list:

```sql
create table device (id text primary key, name text not null, created_at text not null);
create table snapshots (workspace_id text primary key, seq integer not null, body text not null, fetched_at text not null);
create table ops (workspace_id text not null, seq integer not null, body text not null, primary key (workspace_id, seq));
create table outbox (workspace_id text not null, position integer primary key autoincrement, op_id text not null, body text not null, created_at text not null, unique (workspace_id, op_id));
```

- `Device`: select; if none, insert `id = "dev-" + 16 random hex bytes`, `name = os.Hostname()` (fallback `"teamup desktop"`), inside one transaction.
- `ReplaceSnapshot`: transaction: upsert `snapshots`, `delete from ops where workspace_id = ? and seq <= ?`.
- `AppendOps`: `insert or ignore` in one transaction.
- `Head`: `select max(s) from (select seq s from snapshots where workspace_id = ? union all select max(seq) from ops where workspace_id = ?)` with `coalesce(..., 0)`.
- `Enqueue`: `insert or ignore` in one transaction; `Outbox`: `order by position` with `limit` when > 0; `Dequeue`: delete by `op_id in (...)`.
- Timestamps as RFC 3339 UTC text.

- [ ] **Step 4: Run to verify pass**

Run: `cd desktop && go test ./internal/localstore -count=1`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add desktop/internal/localstore desktop/go.mod desktop/go.sum
git commit -m "feat(desktop): almacenamiento local en SQLite"
```

---

### Task 2: auth

**Files:**
- Create: `desktop/internal/auth/keychain.go`, `client.go`, `pkce.go`, `errors.go`
- Create: `desktop/internal/fakeserver/fakeserver.go`
- Test: `desktop/internal/auth/auth_test.go`

**Interfaces:**
- Consumes: `localstore.Device` (id and name, passed in as plain strings).
- Produces:

```go
package auth

var ErrSignedOut = errors.New("auth: signed out")
var ErrNoToken = errors.New("auth: no stored token") // Keychain.Get when empty

// HTTPError is a non-2xx answer from the server, with the api.md error code.
type HTTPError struct {
	Status  int
	Code    string
	Message string
}

type Keychain interface {
	Get() (string, error)
	Set(token string) error
	Delete() error
}
func NewOSKeychain(serverURL string) Keychain // go-keyring, service "teamup", account serverURL
type MemKeychain struct{ /* mutex + value */ } // tests

type Client struct {
	BaseURL     string
	HTTP        *http.Client
	Keychain    Keychain
	DeviceID    string
	DeviceName  string
	OpenBrowser func(url string) error
	Now         func() time.Time
	LoginTimeout time.Duration // 0 means 5 minutes
}

// Restore refreshes from the keychain. false, nil when there is no usable token.
func (c *Client) Restore(ctx context.Context) (bool, error)
func (c *Client) SignIn(ctx context.Context, provider string) error
// AccessToken returns a token valid for at least 30 s more, refreshing if needed.
func (c *Client) AccessToken(ctx context.Context) (string, error)
// Invalidate forgets the cached access token so the next AccessToken refreshes.
func (c *Client) Invalidate()
// Do sends an authorized JSON request. On 401 it refreshes once and retries.
// Non-2xx answers return *HTTPError. out may be nil.
func (c *Client) Do(ctx context.Context, method, path string, body, out any) error
func (c *Client) Me(ctx context.Context) (json.RawMessage, error)
func (c *Client) SignOut(ctx context.Context) error
```

`fakeserver` (package `fakeserver`, imported only from tests):

```go
type Server struct{ *httptest.Server /* unexported state behind a mutex */ }

func New(t *testing.T) *Server // closed on test cleanup
func (s *Server) Close()       // drops open streams, then stops

// Knobs. Setters rather than exported fields so tests can change them while
// server goroutines run without tripping -race.
func (s *Server) SetTamperState(v bool)                          // start redirects with a non-matching state
func (s *Server) SetReject(reject map[string]int)                // op id -> HTTP status for any batch containing it
func (s *Server) SetFailNext(statuses ...int)                    // next POST /mutations calls answer these statuses
func (s *Server) SetResync(v bool)                               // welcome carries resync: true
func (s *Server) SetSnapshot(fn func(seq int64) json.RawMessage) // default body {"seq":N}
func (s *Server) IssueRefreshToken() string                      // mints a valid refresh token
func (s *Server) ExpireAccessTokens()                            // every access token issued so far answers 401
func (s *Server) DropStreams()                                   // closes every open stream server-side
func (s *Server) Push(ops ...json.RawMessage)                    // appends to the log (ops carry "seq") and sends an ops frame

// Inspection.
func (s *Server) Rotations() int
func (s *Server) LastChallengeMethod() string
func (s *Server) LoggedOut() []string   // refresh tokens seen by POST /v1/auth/logout
func (s *Server) BatchSizes() []int     // op count of each POST /mutations that was not an injected failure
func (s *Server) AcceptedIDs() []string // accepted op ids in order
func (s *Server) SnapshotCalls() int
func (s *Server) Presence() <-chan json.RawMessage // presence frames received on streams
func (s *Server) Typing() <-chan json.RawMessage   // typing frames received on streams
```

It implements: `GET /v1/auth/{p}/start` (302 to `redirect_uri?code=code-1&state=<state>`), `POST /v1/auth/token` (both grants; refresh rotates and invalidates the old token; unknown refresh → 401 `unauthorized`), `POST /v1/auth/logout` (204, invalidates), `GET /v1/me`, `GET snapshot`, `POST mutations` (all-or-nothing per batch using `Reject`, echo accepted ops to streams with increasing `seq`), `GET stream` (`hello` → `welcome` with `missed`/`resync`, then gap `ops`; forwards `presence`/`typing` frames onto a channel for assertions).

- [ ] **Step 1: Write the failing tests**

```go
func TestSignInPKCE(t *testing.T) {
	srv := fakeserver.New(t)
	kc := &auth.MemKeychain{}
	c := newClient(srv, kc)
	c.OpenBrowser = func(u string) error { go followRedirect(t, u); return nil } // GETs start, then the loopback
	if err := c.SignIn(ctx, "github"); err != nil {
		t.Fatal(err)
	}
	if tok, _ := kc.Get(); tok == "" {
		t.Fatal("refresh token not stored")
	}
	if got := srv.LastChallengeMethod(); got != "S256" {
		t.Fatalf("challenge method %q", got)
	}
}

func TestSignInRejectsStateMismatch(t *testing.T) {
	srv := fakeserver.New(t)
	srv.SetTamperState(true)
	c := newClient(srv, &auth.MemKeychain{})
	c.OpenBrowser = func(u string) error { go followRedirect(t, u); return nil }
	if err := c.SignIn(ctx, "github"); err == nil {
		t.Fatal("state mismatch accepted")
	}
}

func TestRefreshRotatesKeychain(t *testing.T) {
	srv := fakeserver.New(t)
	kc := &auth.MemKeychain{}
	kc.Set(srv.IssueRefreshToken())
	c := newClient(srv, kc)
	before, _ := kc.Get()
	if ok, err := c.Restore(ctx); !ok || err != nil {
		t.Fatalf("restore = %v, %v", ok, err)
	}
	after, _ := kc.Get()
	if after == before {
		t.Fatal("refresh token not rotated in keychain")
	}
}

func TestDoRefreshesOn401(t *testing.T) {
	srv := fakeserver.New(t)
	kc := &auth.MemKeychain{}
	kc.Set(srv.IssueRefreshToken())
	c := newClient(srv, kc)
	c.Restore(ctx)
	srv.ExpireAccessTokens() // next authorized call answers 401 once
	if _, err := c.Me(ctx); err != nil {
		t.Fatalf("me after expiry: %v", err)
	}
}

func TestRestoreWithRevokedTokenSignsOut(t *testing.T) {
	srv := fakeserver.New(t)
	kc := &auth.MemKeychain{}
	kc.Set("revoked")
	c := newClient(srv, kc)
	if ok, err := c.Restore(ctx); ok || err != nil {
		t.Fatalf("restore = %v, %v, want false, nil", ok, err)
	}
	if _, err := kc.Get(); !errors.Is(err, auth.ErrNoToken) {
		t.Fatal("revoked token left in keychain")
	}
}

func TestSignOutRevokesAndClears(t *testing.T) {
	// sign in, SignOut, assert fakeserver saw logout with the token and keychain is empty,
	// and AccessToken now returns ErrSignedOut.
}
```

(`TestSignOutRevokesAndClears` body: `SignIn` as in the first test, then `c.SignOut(ctx)`, assert `srv.LoggedOut()` contains the stored token, `kc.Get()` is `ErrNoToken`, `c.AccessToken(ctx)` is `ErrSignedOut`.)

- [ ] **Step 2: Run to verify failure**

Run: `cd desktop && go test ./internal/auth -count=1`
Expected: FAIL (package does not compile).

- [ ] **Step 3: Implement**

- `pkce.go`: `verifier = base64url(64 random bytes)`, `challenge = base64url(sha256(verifier))`, `state = base64url(16 random bytes)`. `net.Listen("tcp", "127.0.0.1:0")`, `http.Serve` with a handler on `/callback` that sends `code`/`state`/`error` on a buffered channel and answers a small HTML page ("You can close this window"). Open `BaseURL + "/v1/auth/"+provider+"/start?" + url.Values{redirect_uri, code_challenge, code_challenge_method: S256, state}`. Wait on the channel, `ctx`, or `LoginTimeout`. Compare `state` with `subtle.ConstantTimeCompare`; mismatch → `&HTTPError{Status: 400, Code: "bad_request", Message: "state mismatch"}`. Exchange with `POST /v1/auth/token` `{grantType: "authorization_code", code, codeVerifier, deviceId, deviceName}`; store the refresh token, cache the access token with expiry `Now() + expiresIn`. Shut the listener down in all paths.
- `client.go`: one `sync.Mutex` guards access token, expiry and refresh (refresh is serialized so a rotated token is never reused). `refresh()`: read keychain (`ErrNoToken` → `ErrSignedOut`); `POST /v1/auth/token {grantType: "refresh_token", refreshToken}`; 401 → `Keychain.Delete()`, return `ErrSignedOut`; success → `Keychain.Set(new)` **before** caching the access token. `Restore`: `refresh()`; `ErrSignedOut` → `false, nil`. `Do`: token → request with `Authorization: Bearer`; 401 → `Invalidate`, one retry; non-2xx → decode `{error:{code,message}}` into `*HTTPError` (fall back to `internal`). `SignOut`: best-effort `POST /v1/auth/logout {refreshToken}` (ignore network errors), `Keychain.Delete()`, clear cached token.
- `keychain.go`: `NewOSKeychain` wraps `keyring.Get/Set/Delete("teamup", serverURL)`, mapping `keyring.ErrNotFound` to `ErrNoToken`; `Delete` of a missing entry is not an error.

- [ ] **Step 4: Run to verify pass**

Run: `cd desktop && go test ./internal/auth -count=1`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add desktop/internal/auth desktop/internal/fakeserver desktop/go.mod desktop/go.sum
git commit -m "feat(desktop): login PKCE con loopback y refresh en el llavero"
```

---

### Task 3: syncsvc connection and live ops

**Files:**
- Create: `desktop/internal/syncsvc/backoff.go`, `workspace.go`, `loop.go`
- Test: `desktop/internal/syncsvc/backoff_test.go`, `live_test.go`

**Interfaces:**
- Consumes: `localstore.Store`; `auth.Client` through the `API` interface below; `fakeserver` in tests.
- Produces:

```go
package syncsvc

// API is the slice of auth.Client the sync loop uses.
type API interface {
	AccessToken(ctx context.Context) (string, error)
	Invalidate()
	Do(ctx context.Context, method, path string, body, out any) error
}

// Emitter delivers bridge events (teamup:ops, teamup:presence, teamup:typing, teamup:status).
type Emitter interface{ Emit(name string, data any) }

type Status struct {
	Status string `json:"status"` // offline | connecting | syncing | live | error
	Detail string `json:"detail,omitempty"`
	Resync bool   `json:"resync,omitempty"`
}

type Config struct {
	WorkspaceID string
	ServerURL   string // http(s) base; the stream uses the ws(s) equivalent
	ClientID    string // device id
	Store       localstore.Store
	API         API
	Emit        Emitter
	Backoff     *Backoff
	Sleep       func(ctx context.Context, d time.Duration) error // nil: time-based
	Heartbeat   time.Duration // 0: 5 s
	CompactAt   int           // 0: 1000
}

type Workspace struct{ /* unexported */ }

func New(cfg Config) *Workspace
func (w *Workspace) Snapshot(ctx context.Context) (json.RawMessage, error)
func (w *Workspace) Mutate(ctx context.Context, ops []json.RawMessage) error
func (w *Workspace) Resume(ctx context.Context, lastSeq int64) error
func (w *Workspace) PublishPresence(p json.RawMessage)
func (w *Workspace) Typing(threadID string)
func (w *Workspace) Stop()

type Backoff struct {
	Min, Max time.Duration   // 1 s, 30 s
	Rand     func() float64  // nil: math/rand/v2
}
func (b *Backoff) Next() time.Duration // rand * min(Max, Min << attempt), then attempt++
func (b *Backoff) Reset()
```

Event names are constants: `EventOps = "teamup:ops"`, `EventPresence = "teamup:presence"`, `EventTyping = "teamup:typing"`, `EventStatus = "teamup:status"`.

- [ ] **Step 1: Write the failing tests**

```go
func TestBackoffGrowsAndCaps(t *testing.T) {
	b := &syncsvc.Backoff{Min: time.Second, Max: 30 * time.Second, Rand: func() float64 { return 1 }}
	want := []time.Duration{1, 2, 4, 8, 16, 30, 30}
	for i, w := range want {
		if got := b.Next(); got != w*time.Second {
			t.Fatalf("attempt %d = %v, want %v", i, got, w*time.Second)
		}
	}
	b.Reset()
	if got := b.Next(); got != time.Second {
		t.Fatalf("after reset = %v", got)
	}
}

func TestSnapshotLocalFirst(t *testing.T) {
	// fakeserver down (closed) + store holding a snapshot: Snapshot returns it without error.
	// fakeserver up + empty store: Snapshot fetches GET snapshot, stores it, returns it.
}

func TestLiveOpsStoredThenEmitted(t *testing.T) {
	srv, w, rec, st := setup(t) // rec records emitted events in order
	w.Resume(ctx, 0)
	rec.waitStatus(t, "live")
	srv.Push(op(`{"id":"o1","seq":1}`))
	evt := rec.waitEvent(t, syncsvc.EventOps)
	if !containsID(evt, "o1") {
		t.Fatalf("ops event = %s", evt)
	}
	if h, _ := st.Head(ctx, "ws"); h != 1 {
		t.Fatalf("op not stored before emit, head = %d", h)
	}
}

func TestMissedGapArrivesAsOps(t *testing.T) {
	// server log has seq 1..3, store head 1: hello carries lastSeq 1, the gap (2,3) is stored and emitted.
}

func TestResyncReplacesSnapshot(t *testing.T) {
	// srv.SetResync(true), server snapshot seq 50: after Resume the store snapshot seq is 50,
	// local ops <= 50 are gone, and a teamup:status with resync: true was emitted.
}

func TestReconnectAfterDrop(t *testing.T) {
	// srv.DropStreams(): status offline, then connecting, then live again;
	// Sleep was called with Backoff durations; the second hello carries the stored head.
}
```

(Bodies of the comment-described tests follow the same `setup` / `rec` helpers: `setup` builds a `fakeserver`, a real SQLite store in `t.TempDir()`, a signed-in `auth.Client` against the fake, and a `Workspace` with `Sleep` that records durations and returns immediately.)

- [ ] **Step 2: Run to verify failure**

Run: `cd desktop && go test ./internal/syncsvc -count=1`
Expected: FAIL (package does not compile).

- [ ] **Step 3: Implement**

- `workspace.go`: `Snapshot`: local hit → return body; miss → `API.Do(GET /v1/workspaces/{id}/snapshot)` into `json.RawMessage`, read its `seq`, `ReplaceSnapshot`, return. `Resume`: (Task 5 adds replay) start the loop goroutine once (`sync.Once` per `Workspace`), `context.WithCancel` owned by `Stop`.
- `loop.go`: `run(ctx)`: forever until ctx done: emit `connecting`; `token := API.AccessToken`; dial `ws(s)://…/v1/workspaces/{id}/stream?accessToken=<token>` with `coder/websocket`; 401 on dial → `API.Invalidate()` and retry; `ErrSignedOut` → emit `error` "signed out" and return. On connect send `hello {clientId, lastSeq: Store.Head}`. Read loop: `welcome` → if `resync`: `GET snapshot` → `ReplaceSnapshot` → emit status `{syncing, resync: true}`; else emit `syncing` if `missed`, `live` otherwise. `ops` → `AppendOps` then emit `EventOps` with the op bodies. `presence` → emit `EventPresence` with `entries`. `typing` → emit `EventTyping` `{threadId, actorId}`. `error` frames → emit status `error` with `detail`. On read error: emit `offline`, `Sleep(Backoff.Next())`, loop. `Backoff.Reset()` after a `welcome`. All writes to the conn go through one mutex.

- [ ] **Step 4: Run to verify pass**

Run: `cd desktop && go test ./internal/syncsvc -count=1 -race`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add desktop/internal/syncsvc
git commit -m "feat(desktop): conexión de sync y ops en vivo"
```

---

### Task 4: syncsvc outbox drain

**Files:**
- Create: `desktop/internal/syncsvc/outbox.go`
- Modify: `desktop/internal/syncsvc/workspace.go` (`Mutate`), `loop.go` (drain trigger)
- Test: `desktop/internal/syncsvc/outbox_test.go`

**Interfaces:**
- Consumes: Task 3 `Workspace`, `Config`, `API`, `Backoff`; `localstore.Enqueue/Outbox/Dequeue`.
- Produces: `Mutate` enqueues and signals the loop; the loop drains after `welcome` and after each signal while connected.

- [ ] **Step 1: Write the failing tests**

```go
func TestMutateDrainsInBatchesOf100(t *testing.T) {
	srv, w, rec, st := setup(t)
	w.Resume(ctx, 0)
	rec.waitStatus(t, "live")
	w.Mutate(ctx, taskOps(250)) // 250 task.create ops
	rec.waitOutboxEmpty(t, st)
	if got := srv.BatchSizes(); !slices.Equal(got, []int{100, 100, 50}) {
		t.Fatalf("batches = %v", got)
	}
}

func TestOfflineMutateDrainsOnReconnect(t *testing.T) {
	// server down: Mutate succeeds, ops stay in the outbox; server up: they drain and srv.Accepted has them in order.
}

func TestDrainBacksOffOn5xxAnd429(t *testing.T) {
	// srv.SetFailNext(503, 429): the batch is retried; Sleep saw two backoff durations; ops accepted once each.
}

func TestRejectedOpIsIsolated(t *testing.T) {
	srv, w, rec, st := setup(t)
	srv.SetReject(map[string]int{"bad": 403})
	w.Resume(ctx, 0)
	rec.waitStatus(t, "live")
	w.Mutate(ctx, []json.RawMessage{taskOp("good-1"), taskOp("bad"), taskOp("good-2")})
	rec.waitOutboxEmpty(t, st)
	if got := srv.AcceptedIDs(); !slices.Equal(got, []string{"good-1", "good-2"}) {
		t.Fatalf("accepted = %v", got)
	}
	if s := rec.lastStatus(); !s.Resync || s.Detail == "" {
		t.Fatalf("status after rejection = %+v", s)
	}
}

func TestDrain401RefreshesOnce(t *testing.T) {
	// srv.ExpireAccessTokens(): the batch succeeds after one refresh; srv.Rotations() == 1.
}
```

- [ ] **Step 2: Run to verify failure**

Run: `cd desktop && go test ./internal/syncsvc -run 'Mutate|Drain|Rejected|Offline' -count=1`
Expected: FAIL.

- [ ] **Step 3: Implement**

- `Mutate`: parse each op's `id` (`bad_request` `*auth.HTTPError`-shaped error if missing), `Store.Enqueue`, non-blocking send on a `drain` channel (buffer 1).
- `outbox.go` `drain(ctx)`: while connected: `batch := Store.Outbox(ws, 100)`; empty → emit `live`, return. Emit `syncing`. `API.Do(POST /v1/workspaces/{id}/mutations, {clientId, ops: batch bodies})`:
  - nil → `Dequeue(batch ids)`, `Backoff.Reset()`, continue.
  - `*auth.HTTPError` 400/403 → `isolate(batch)`: send each op alone; accepted → dequeue; 400/403 alone → dequeue and remember `id`; other errors → stop and back off. After isolation, if any were dropped emit status `{status: "syncing", resync: true, detail: "rejected N op(s)"}`.
  - `auth.ErrSignedOut` → emit `error` "signed out", stop the loop.
  - anything else (network, 5xx, 429) → `Sleep(Backoff.Next())`, retry the same batch.
- 401 is already handled inside `auth.Client.Do`.

- [ ] **Step 4: Run to verify pass**

Run: `cd desktop && go test ./internal/syncsvc -count=1 -race`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add desktop/internal/syncsvc
git commit -m "feat(desktop): outbox con drenado por lotes y reintentos"
```

---

### Task 5: syncsvc replay, compaction, presence

**Files:**
- Modify: `desktop/internal/syncsvc/workspace.go`, `loop.go`
- Test: `desktop/internal/syncsvc/replay_test.go`

**Interfaces:**
- Consumes: Tasks 3-4.
- Produces: final `Resume`, `PublishPresence`, `Typing` behaviour.

- [ ] **Step 1: Write the failing tests**

```go
func TestResumeReplaysLocalOpsThenOutbox(t *testing.T) {
	srv, w, rec, st := setup(t)
	srv.Close() // offline: nothing live may interleave
	st.ReplaceSnapshot(ctx, "ws", localstore.Snapshot{Seq: 5, Body: raw(`{"seq":5}`)})
	st.AppendOps(ctx, "ws", []localstore.Op{{Seq: 6, Body: raw(`{"id":"s6","seq":6}`)}, {Seq: 7, Body: raw(`{"id":"s7","seq":7}`)}})
	st.Enqueue(ctx, "ws", []localstore.OutboxOp{{ID: "local-1", Body: raw(`{"id":"local-1"}`)}})
	w.Resume(ctx, 6)
	got := rec.opIDs(syncsvc.EventOps)
	if !slices.Equal(got, []string{"s7", "local-1"}) {
		t.Fatalf("replayed = %v", got)
	}
}

func TestCompactionAboveThreshold(t *testing.T) {
	// CompactAt: 3; push 4 ops: the loop fetched a fresh snapshot (srv.SnapshotCalls() == 2 counting the first)
	// and Store.OpCount dropped to the ops newer than it.
}

func TestPresenceHeartbeat(t *testing.T) {
	// Heartbeat: 20ms; PublishPresence once: the server receives >= 3 presence frames with the same body.
	// Before connecting, PublishPresence does not block or error.
}

func TestTypingDroppedWhenOffline(t *testing.T) {
	// no connection: Typing returns without blocking; after live, Typing reaches the server as a typing frame.
}
```

- [ ] **Step 2: Run to verify failure**

Run: `cd desktop && go test ./internal/syncsvc -run 'Resume|Compaction|Presence|Typing' -count=1`
Expected: FAIL.

- [ ] **Step 3: Implement**

- `Resume(ctx, lastSeq)`: synchronously emit `EventOps` with `Store.OpsSince(lastSeq)` bodies (if any), then `EventOps` with `Store.Outbox(0)` bodies (if any), then start the loop (once).
- After each `AppendOps`, if `OpCount > CompactAt`: `GET snapshot` → `ReplaceSnapshot`. No event: the frontend already has those ops.
- `PublishPresence`: store the last presence under a mutex; if connected, write `{"type":"presence", ...fields}` now. The loop runs a ticker (`Heartbeat`) while connected that re-sends the last presence.
- `Typing`: if connected write `{"type":"typing","threadId":...}`, else drop. Never block the caller: writes use a short context (1 s).

- [ ] **Step 4: Run to verify pass**

Run: `cd desktop && go test ./internal/syncsvc -count=1 -race`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add desktop/internal/syncsvc
git commit -m "feat(desktop): replay al reanudar, compactación y heartbeat de presencia"
```

---

### Task 6: bridge

**Files:**
- Create: `desktop/internal/bridge/bridge.go`, `errors.go`
- Modify: `desktop/internal/localstore/store.go`, `sqlite.go` (cached `/me`, migration 2)
- Test: `desktop/internal/bridge/bridge_test.go`, `desktop/internal/localstore/sqlite_test.go`

**Interfaces:**
- Consumes: `auth.Client`, `localstore.Store`, `syncsvc.New/Config/Emitter`.
- Adds to `localstore.Store` (spec amendment "cached /me"):

```go
// SaveMe stores the last GET /v1/me answer; Me returns it (false when none).
SaveMe(ctx context.Context, body json.RawMessage) error
Me(ctx context.Context) (json.RawMessage, bool, error)
// ClearMe forgets it (sign-out).
ClearMe(ctx context.Context) error
```

Migration 2: `create table me (id integer primary key check (id = 1), body text not null, fetched_at text not null)`.
- Produces (method names and argument order are the `BridgeApi` contract):

```go
package bridge

type Bridge struct{ /* auth, store, serverURL, emitter, mu, workspaces map[string]*syncsvc.Workspace */ }

func New(a *auth.Client, st localstore.Store, serverURL string, emit syncsvc.Emitter) *Bridge

func (b *Bridge) Session() (json.RawMessage, error)              // null when signed out
func (b *Bridge) SignIn(provider string) (json.RawMessage, error)
func (b *Bridge) SignOut() error
func (b *Bridge) Snapshot(workspaceID string) (json.RawMessage, error)
func (b *Bridge) Mutate(workspaceID, opsJSON string) error
func (b *Bridge) PublishPresence(workspaceID, presenceJSON string) error
func (b *Bridge) Typing(workspaceID, threadID string) error
func (b *Bridge) Resume(workspaceID string, lastSeq int64) error
func (b *Bridge) GitTree(ref string) (json.RawMessage, error)
func (b *Bridge) GitFile(path, ref string) (json.RawMessage, error)
func (b *Bridge) GitDiff(path, from, to string) (json.RawMessage, error)
func (b *Bridge) GitStatus() (json.RawMessage, error)
func (b *Bridge) GitBranches() ([]string, error)
func (b *Bridge) GitHead() (string, error)
func (b *Bridge) OpenWorkspace(path string) error
func (b *Bridge) PickWorkspaceFolder() (string, error)

// Error is what the frontend receives as the call error's cause.
type Error struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}
func (e *Error) Error() string
func (e *Error) MarshalJSON() ([]byte, error)
func toError(err error) error // *auth.HTTPError -> its code; auth.ErrSignedOut -> unauthorized; else internal "internal error"
```

The Wails service methods take no `context.Context` so the argument positions match `BridgeApi`; each method uses `context.Background()` with a 30 s timeout (`SignIn`: `LoginTimeout` + 30 s).

- [ ] **Step 1: Write the failing tests**

```go
func TestMethodSetMatchesBridgeApi(t *testing.T) {
	want := []string{"GitBranches", "GitDiff", "GitFile", "GitHead", "GitStatus", "GitTree",
		"Mutate", "OpenWorkspace", "PickWorkspaceFolder", "PublishPresence", "Resume",
		"Session", "SignIn", "SignOut", "Snapshot", "Typing"}
	var got []string
	ty := reflect.TypeOf(&bridge.Bridge{})
	for i := 0; i < ty.NumMethod(); i++ {
		got = append(got, ty.Method(i).Name)
	}
	if !slices.Equal(got, want) {
		t.Fatalf("methods = %v", got)
	}
}

func TestSessionOfflineUsesCachedMe(t *testing.T) {
	srv := fakeserver.New(t)
	kc := &auth.MemKeychain{}
	b := signedInBridge(t, srv, kc) // Session() once online: /me is cached
	srv.Close()                      // server down, refresh token still in the keychain
	got, err := b.Session()
	if err != nil || !strings.Contains(string(got), `"workspaces"`) {
		t.Fatalf("offline session = %s, %v", got, err)
	}
}

func TestMeCacheRoundTrip(t *testing.T) { // localstore_test
	// SaveMe twice keeps only the last body; ClearMe makes Me return false.
}

func TestSessionNullWhenSignedOut(t *testing.T) {
	b := newBridge(t, fakeserver.New(t), &auth.MemKeychain{})
	got, err := b.Session()
	if err != nil || string(got) != "null" {
		t.Fatalf("session = %s, %v", got, err)
	}
}

func TestErrorsCarryApiCodes(t *testing.T) {
	b := signedInBridge(t)
	_, err := b.GitTree("")
	assertCode(t, err, "not_found")
	err = b.Mutate("ws", "not json")
	assertCode(t, err, "bad_request")
	var e *bridge.Error
	errors.As(err, &e)
	out, _ := json.Marshal(e)
	if !strings.Contains(string(out), `"code":"bad_request"`) {
		t.Fatalf("marshal = %s", out)
	}
}

func TestSignOutStopsWorkspaces(t *testing.T) {
	// Resume a workspace, SignOut: the fake server's stream closes and no reconnect happens (no new conn within 100ms).
}
```

- [ ] **Step 2: Run to verify failure**

Run: `cd desktop && go test ./internal/bridge -count=1`
Expected: FAIL.

- [ ] **Step 3: Implement**

- `Session`: `auth.Restore`; false, nil → `json.RawMessage("null")` (and `ClearMe`); true → `auth.Me`, then `SaveMe`. When `Restore` or `Me` fails with anything other than `*auth.HTTPError` or `auth.ErrSignedOut` (the server is unreachable) and the keychain still holds a token, return the cached `Me`; with no cache, return the error. `SignIn`: `auth.SignIn` then `auth.Me` + `SaveMe`. `SignOut` also calls `ClearMe`.
- `workspace(id)`: lazily `syncsvc.New` per workspace id under the mutex (`ClientID` from `Store.Device`).
- `Mutate`: `json.Unmarshal(opsJSON, &[]json.RawMessage)`; failure → `&Error{"bad_request", "ops must be a JSON array"}`.
- `SignOut`: `Stop` every workspace, clear the map, `auth.SignOut`.
- `Git*`, `OpenWorkspace`, `PickWorkspaceFolder`: `&Error{Code: "not_found", Message: "available in fase 3b"}`.
- Every exported method returns `toError(err)`.

- [ ] **Step 4: Run to verify pass**

Run: `cd desktop && go test ./internal/bridge -count=1 -race`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add desktop/internal/bridge
git commit -m "feat(desktop): bridge con el contrato de BridgeClient"
```

---

### Task 7: Wails shell

**Files:**
- Create: `desktop/internal/shell/shell.go`, `bridgeshim.go`, `desktop/cmd/teamup/main.go`, `desktop/cmd/teamup/dist/.gitkeep`, `desktop/scripts/build-frontend.sh`
- Modify: `.gitignore` (`desktop/cmd/teamup/dist/*` except `.gitkeep`)
- Test: `desktop/internal/shell/shell_test.go`

**Interfaces:**
- Consumes: `bridge.New`, `auth.NewOSKeychain`, `localstore.OpenSQLite`.
- Produces:

```go
package shell

// BridgeFQN is the Wails binding prefix of bridge.Bridge methods.
const BridgeFQN = "github.com/frannpineroo/teamup/desktop/internal/bridge.Bridge."

// Methods is the BridgeApi method list the shim exposes on window.teamup.
var Methods = []string{"Session", "SignIn", "SignOut", "Snapshot", "Mutate", "PublishPresence",
	"Typing", "Resume", "GitTree", "GitFile", "GitDiff", "GitStatus", "GitBranches", "GitHead",
	"OpenWorkspace", "PickWorkspaceFolder"}

// Handler serves assets from next and injects the bridge shim into index.html.
func Handler(next http.Handler) http.Handler
```

The shim served at `/teamup-bridge.js` (module):

```js
import { Call, Events } from "/wails/runtime.js";
window.wails = Object.assign(window.wails || {}, { Events });
const fqn = "github.com/frannpineroo/teamup/desktop/internal/bridge.Bridge.";
window.teamup = Object.fromEntries(
  METHODS.map((m) => [m, (...args) => Call.ByName(fqn + m, ...args)]),
);
```

(`METHODS` is rendered from `shell.Methods` as a JSON array.) `Handler` inserts `<script type="module" src="/teamup-bridge.js"></script>` immediately before the first `<script` in `index.html`: module scripts execute in document order, so `window.teamup` exists before the app module picks its client.

- [ ] **Step 1: Write the failing tests**

```go
func TestIndexGetsShimBeforeAppScript(t *testing.T) {
	next := http.FileServerFS(fstest.MapFS{"index.html": {Data: []byte(
		`<html><head><script type="module" src="/assets/app.js"></script></head></html>`)}})
	rec := httptest.NewRecorder()
	shell.Handler(next).ServeHTTP(rec, httptest.NewRequest("GET", "/", nil))
	body := rec.Body.String()
	shim := strings.Index(body, `src="/teamup-bridge.js"`)
	app := strings.Index(body, `src="/assets/app.js"`)
	if shim < 0 || shim > app {
		t.Fatalf("shim not before app script:\n%s", body)
	}
}

func TestShimListsEveryMethod(t *testing.T) {
	rec := httptest.NewRecorder()
	shell.Handler(http.NotFoundHandler()).ServeHTTP(rec, httptest.NewRequest("GET", "/teamup-bridge.js", nil))
	if ct := rec.Header().Get("Content-Type"); !strings.Contains(ct, "javascript") {
		t.Fatalf("content type %q", ct)
	}
	for _, m := range shell.Methods {
		if !strings.Contains(rec.Body.String(), `"`+m+`"`) {
			t.Fatalf("shim missing %s", m)
		}
	}
}

func TestBridgeFQNMatchesPackage(t *testing.T) {
	ty := reflect.TypeOf(bridge.Bridge{})
	if got := ty.PkgPath() + "." + ty.Name() + "."; got != shell.BridgeFQN {
		t.Fatalf("fqn %q, want %q", shell.BridgeFQN, got)
	}
}
```

- [ ] **Step 2: Run to verify failure**

Run: `cd desktop && go test ./internal/shell -count=1`
Expected: FAIL.

- [ ] **Step 3: Implement**

- `shell.go`: for `/` and `/index.html`, fetch from `next` via `httptest.NewRecorder`, inject, write with the recorded headers minus `Content-Length`. `/teamup-bridge.js`: `text/javascript`. Everything else: `next`.
- `main.go` (`//go:embed all:dist`): read `TEAMUP_SERVER_URL` (default `http://localhost:8787`); open SQLite at `<os.UserConfigDir()>/teamup/teamup.db`; `Device`; build `auth.Client{BaseURL, HTTP: &http.Client{Timeout: 30 * time.Second}, Keychain: auth.NewOSKeychain(url), DeviceID, DeviceName}`; `app := application.New(application.Options{Name: "teamup", Services: []application.Service{application.NewService(br)}, Assets: application.AssetOptions{Handler: shell.Handler(application.AssetFileServerFS(distFS))}})`; `OpenBrowser` uses the app's browser API; the emitter adapts `app.Event.Emit(name, data)`; one window `Title: "teamup", Width: 1280, Height: 800, URL: "/"`; `app.Run()`. Confirm the exact beta.17 names (`app.Event`, `app.Browser.OpenURL`, `app.Window.NewWithOptions`) against the module source before writing them.
- `build-frontend.sh`: `set -euo pipefail`; `(cd frontend && npm run build)`; replace `desktop/cmd/teamup/dist` contents with `frontend/dist`, keeping `.gitkeep`.
- `cd desktop && go build ./...` must succeed on the host OS.

- [ ] **Step 4: Run to verify pass**

Run: `cd desktop && go test ./internal/shell -count=1 && go vet ./... && go build ./...`
Expected: PASS and a successful build.

- [ ] **Step 5: Commit**

```bash
git add desktop/internal/shell desktop/cmd desktop/scripts .gitignore desktop/go.mod desktop/go.sum
git commit -m "feat(desktop): shell de Wails con el shim del bridge"
```

---

### Task 8: end-to-end, spec amendment, docs

**Files:**
- Create: `desktop/internal/e2e/e2e_test.go`
- Modify: `shared/entities.md` (desktop line), `AGENTS.md` (desktop section), `docs/ROADMAP.md` (fase 3 row)

**Interfaces:**
- Consumes: everything above; the real server binary built from `server/cmd/server`.

- [ ] **Step 1: Write the test**

```go
func TestTwoDevicesConverge(t *testing.T) {
	if testing.Short() {
		t.Skip("builds and runs the real server")
	}
	base := startServer(t) // go build ../../../server/cmd/server into t.TempDir(); run with a minimal env:
	// PATH, HOME, TEAMUP_ADDR=127.0.0.1:<free port>, TEAMUP_PUBLIC_URL=http://127.0.0.1:<port>;
	// no DB, no OAuth => memstore + dev-login. Poll /health until 200.
	a := device(t, base, "francisco") // dev-login -> refresh token in a MemKeychain -> auth.Client
	b := device(t, base, "martin")
	wsA, recA := workspace(t, a)
	wsB, recB := workspace(t, b)
	wsB.Resume(ctx, 0)
	recB.waitStatus(t, "live")

	// A mutates before connecting (offline outbox), then resumes.
	wsA.Mutate(ctx, []json.RawMessage{
		taskCreate("op-e2e-task", "task-e2e", "From desktop A"),
		threadCreatePrivate("op-e2e-th", "thread-e2e"),
		messageCreate("op-e2e-msg", "msg-e2e", "thread-e2e", "secret"),
	})
	wsA.Resume(ctx, 0)
	recA.waitStatus(t, "live")

	recB.waitOpID(t, "op-e2e-task")
	if recB.sawOpID("op-e2e-th") || recB.sawOpID("op-e2e-msg") {
		t.Fatal("private thread ops leaked to another member")
	}
	recA.waitOpID(t, "op-e2e-msg") // the author sees its own private ops echoed
}
```

- [ ] **Step 2: Run it**

Run: `cd desktop && go test ./internal/e2e -count=1 -v`
Expected: PASS (it exercises code from Tasks 1-6; a failure here is a bug in those packages, fixed in this task).

- [ ] **Step 3: Docs and spec amendment**

- `shared/entities.md`, line 7: replace `` `desktop/internal/store` (Go) + local SQLite schema `` with: `` `desktop/internal/localstore` (Go): keeps the server snapshot as a document, the oplog tail and an outbox in local SQLite; it never applies ops, so it cannot drift from this model ``.
- `AGENTS.md`, new `## Desktop` section: `desktop/scripts/build-frontend.sh`, `cd desktop && go run ./cmd/teamup` (needs the server on `TEAMUP_SERVER_URL`, default `http://localhost:8787`), `go test ./...` (`-short` skips the end-to-end test), local data at `<UserConfigDir>/teamup/teamup.db`, refresh token in the OS keychain under service `teamup`.
- `docs/ROADMAP.md`: fase 3 row → `🚧 3a hecha (desktop + sync); 3b (Git) pendiente`, Dónde: `docs/specs/desktop-local-first.md`.

- [ ] **Step 4: Full verification**

Run: `cd desktop && go vet ./... && go test ./... -count=1 -race` and `cd server && go test ./... -count=1`
Expected: PASS in both modules.

- [ ] **Step 5: Manual checklist** (spec § Testing, run by the human with Postgres and real OAuth; record the outcome in the ledger)

- [ ] **Step 6: Commit**

```bash
git add desktop/internal/e2e shared/entities.md AGENTS.md docs/ROADMAP.md
git commit -m "test(desktop): end-to-end contra el servidor real y docs de fase 3a"
```

---

## Self-review (spec coverage)

| Spec item | Task |
| --- | --- |
| Bridge contract, 16 methods, 4 events, fase 3b stubs | 6, 7 |
| Errors carry `api.md` codes | 2 (`HTTPError`), 6 (`Error`) |
| Local store: snapshots, ops, outbox, device | 1 |
| Sign-in PKCE, state check, keychain, rotation, sign-out | 2 |
| Read path: local-first `Snapshot`, `Resume` replay order | 3, 5 |
| Live path: store-then-emit, `missed`, `resync`, compaction, heartbeat, statuses | 3, 5 |
| Write path: batches of 100, response table, isolation | 4 |
| Reconnect and backoff, injectable clock | 3, 4 |
| No `Origin` from the Go side | 3 (plain `coder/websocket` dial, no header) |
| `entities.md` amendment, `AGENTS.md`, ROADMAP | 8 |
| End-to-end two devices, visibility | 8 |
| Manual checklist | 8 step 5 |
