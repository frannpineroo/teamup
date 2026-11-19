// Package bridge is the Go side of frontend/src/client/bridgeClient.ts: every exported
// method of Bridge is one BridgeApi method, bound by Wails as window.teamup.<Method>.
// It decodes arguments, maps errors onto api.md codes and hands the work to auth,
// localstore and syncsvc. It holds no sync logic of its own.
package bridge

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"sync"
	"time"

	"github.com/frannpineroo/teamup/desktop/internal/agentcli"
	"github.com/frannpineroo/teamup/desktop/internal/agentsessions"
	"github.com/frannpineroo/teamup/desktop/internal/assignwatch"
	"github.com/frannpineroo/teamup/desktop/internal/auth"
	"github.com/frannpineroo/teamup/desktop/internal/gitsvc"
	"github.com/frannpineroo/teamup/desktop/internal/localstore"
	"github.com/frannpineroo/teamup/desktop/internal/notify"
	"github.com/frannpineroo/teamup/desktop/internal/syncsvc"
	"github.com/frannpineroo/teamup/desktop/internal/termsvc"
)

const callTimeout = 30 * time.Second

type Bridge struct {
	auth      *auth.Client
	store     localstore.Store
	serverURL string
	emit      syncsvc.Emitter

	mu         sync.Mutex
	workspaces map[string]*syncsvc.Workspace
	signingIn  *signInAttempt // the SignIn in flight, for CancelSignIn

	watcher     *assignwatch.Watcher
	stopWatcher func()

	// PickFolder opens the system folder dialog; main wires it to Wails. It is a field,
	// not a method, so it is not bound on window.teamup.
	PickFolder func() (string, error)
	// AppInstalled and OpenWith use Launch Services; tests replace them without opening apps.
	AppInstalled func(app string) bool
	OpenWith     func(app string, paths ...string) error
	// HomeDir is shown as ~ in Recent; empty means os.UserHomeDir.
	HomeDir string

	// Terminals and CLIs back the embedded terminal. Fields, not methods, so they are not
	// bound on window.teamup; main uses Terminals to close sessions on quit, and tests
	// swap both.
	Terminals *termsvc.Service
	CLIs      *agentcli.Detector
	Sessions  *agentsessions.Index

	// ContextDir holds the task prompts handed to agent CLIs; empty means
	// <UserConfigDir>/teamup/context. A field, so it is not bound on window.teamup.
	ContextDir string

	// Notifier posts macOS notifications; nil outside a .app, where Notify does nothing. A
	// field, so it is not bound on window.teamup.
	Notifier notify.Sender

	// AssignmentInterval is how often the watcher reads every project's ops, while there is
	// a session; zero means it does not run. A field, so it is not bound on window.teamup.
	AssignmentInterval time.Duration

	scanMu sync.Mutex // one push scan at a time; see scanPushes

	runs *agentRuns // reports agent terminals as agent runs

	gitMu  sync.Mutex
	active string // workspace the frontend last loaded a snapshot for
	git    *gitsvc.Service
	gitFor string // path git was opened from
	// selected is the worktree that is the git context; empty is the clone.
	selected map[string]string
}

func New(a *auth.Client, st localstore.Store, serverURL string, emit syncsvc.Emitter) *Bridge {
	b := &Bridge{auth: a, store: st, serverURL: serverURL, emit: emit, workspaces: map[string]*syncsvc.Workspace{}, selected: map[string]string{},
		Terminals: termsvc.New(emit, termsvc.Options{Agents: AgentNames()}), CLIs: &agentcli.Detector{},
		Sessions: agentsessions.NewIndex(""), AppInstalled: appInstalled, OpenWith: openWith}
	b.runs = newAgentRuns(b)
	b.wireRuns()
	return b
}

// AgentNames maps each agent CLI's binary to its display name. A function, not a method, so
// it is not bound on window.teamup.
func AgentNames() map[string]string {
	names := make(map[string]string, len(agentcli.Catalog))
	for _, c := range agentcli.Catalog {
		names[c.Binary] = c.Name
	}
	return names
}

// Notify posts a macOS notification. targetJSON is a notify.Target; clicking the
// notification sends it back as the notification:open event.
func (b *Bridge) Notify(title, body, targetJSON string) error {
	var target notify.Target
	if err := json.Unmarshal([]byte(targetJSON), &target); err != nil {
		return &Error{Code: "bad_request", Message: "target must be a JSON object"}
	}
	if b.Notifier == nil {
		return nil
	}
	return toError(b.Notifier.Send(title, body, target))
}

// Session restores the session from the keychain and returns GET /v1/me, or null when
// signed out. When the server is unreachable but a session is stored, it returns the
// last /me so the app can open on the local snapshot.
func (b *Bridge) Session() (json.RawMessage, error) {
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	ok, err := b.auth.Restore(ctx)
	if err == nil && !ok {
		// A remembered active sign-in means the server refused the session: it expired.
		_ = b.store.MarkSignInExpired(ctx)
		_ = b.store.ClearMe(ctx)
		return json.RawMessage("null"), nil
	}
	var me json.RawMessage
	if err == nil {
		me, err = b.auth.Me(ctx)
	}
	if err == nil {
		if err := b.remember(ctx, me); err != nil {
			return nil, toError(err)
		}
		return me, nil
	}
	if unreachable(err) && b.hasStoredSession() {
		if cached, found, cerr := b.store.Me(ctx); cerr == nil && found {
			b.startAssignments() // it keeps trying until the server answers
			return cached, nil
		}
	}
	return nil, toError(err)
}

type signInAttempt struct{ cancel context.CancelFunc }

// SignIn runs the browser sign-in and returns GET /v1/me. CancelSignIn ends it early with
// code cancelled.
func (b *Bridge) SignIn(provider string) (json.RawMessage, error) {
	timeout := b.auth.LoginTimeout
	if timeout <= 0 {
		timeout = 5 * time.Minute
	}
	ctx, cancel := context.WithTimeout(context.Background(), timeout+callTimeout)
	defer cancel()
	attempt := &signInAttempt{cancel: cancel}
	b.mu.Lock()
	b.signingIn = attempt
	b.mu.Unlock()
	defer func() {
		// Only forget our own attempt: a newer SignIn may have replaced it.
		b.mu.Lock()
		if b.signingIn == attempt {
			b.signingIn = nil
		}
		b.mu.Unlock()
	}()

	err := b.auth.SignIn(ctx, provider)
	if err == nil {
		var me json.RawMessage
		if me, err = b.auth.Me(ctx); err == nil {
			if err = b.remember(ctx, me); err == nil {
				return me, nil
			}
		}
	}
	if errors.Is(ctx.Err(), context.Canceled) {
		return nil, &Error{Code: "cancelled", Message: "sign-in cancelled"}
	}
	return nil, toError(err)
}

// CancelSignIn ends the SignIn in flight, if any.
func (b *Bridge) CancelSignIn() error {
	b.mu.Lock()
	attempt := b.signingIn
	b.signingIn = nil
	b.mu.Unlock()
	if attempt != nil {
		attempt.cancel()
	}
	return nil
}

// AuthMethods returns GET /v1/auth/methods: {"methods": [...]}.
func (b *Bridge) AuthMethods() (json.RawMessage, error) {
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	methods, err := b.auth.Methods(ctx)
	if err != nil {
		return nil, toError(err)
	}
	if methods == nil {
		methods = []string{}
	}
	out, err := json.Marshal(map[string][]string{"methods": methods})
	if err != nil {
		return nil, toError(err)
	}
	return out, nil
}

// EmailSend asks the server to email a sign-in code.
func (b *Bridge) EmailSend(email string) error {
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	return toError(b.auth.EmailSend(ctx, email))
}

// EmailVerify signs in with an emailed code and returns GET /v1/me, like SignIn. name is
// only needed when the server answers name_required.
func (b *Bridge) EmailVerify(email, code, name string) (json.RawMessage, error) {
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	if err := b.auth.EmailVerify(ctx, email, code, name); err != nil {
		return nil, toError(err)
	}
	me, err := b.auth.Me(ctx)
	if err != nil {
		return nil, toError(err)
	}
	if err := b.remember(ctx, me); err != nil {
		return nil, toError(err)
	}
	return me, nil
}

// SignedOutReason says why there is no session: {"reason":"expired","email":...} when the
// last session was rejected, {"reason":"none","email":null} otherwise.
func (b *Bridge) SignedOutReason() (json.RawMessage, error) {
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	email, reason, found, err := b.store.LastSignIn(ctx)
	if err != nil {
		return nil, toError(err)
	}
	if !found || reason != "expired" {
		return json.RawMessage(`{"reason":"none","email":null}`), nil
	}
	out, err := json.Marshal(map[string]string{"reason": "expired", "email": email})
	if err != nil {
		return nil, toError(err)
	}
	return out, nil
}

// sessionExpired runs when a sync loop's refresh is rejected: every loop stops, the
// sign-in is marked expired and the frontend hears auth:expired. It runs on its own
// goroutine, because Stop waits for the loop that reported it.
func (b *Bridge) sessionExpired() {
	b.stopWorkspaces()
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	_ = b.store.MarkSignInExpired(ctx)
	b.emit.Emit("auth:expired", nil)
}

// remember caches /me and claims the local data for its user. When the data belonged to
// another account it has just been wiped, so the sync loops built on it are stopped.
func (b *Bridge) remember(ctx context.Context, me json.RawMessage) error {
	var body struct {
		User struct {
			ID    string `json:"id"`
			Email string `json:"email"`
		} `json:"user"`
	}
	if err := json.Unmarshal(me, &body); err != nil || body.User.ID == "" {
		return errors.New("bridge: /v1/me without a user id")
	}
	reset, err := b.store.ClaimOwner(ctx, body.User.ID)
	if err != nil {
		return err
	}
	if reset {
		b.stopWorkspaces()
	}
	if err := b.store.SaveLastSignIn(ctx, body.User.Email); err != nil {
		return err
	}
	if err := b.store.SaveMe(ctx, me); err != nil {
		return err
	}
	b.startAssignments()
	return nil
}

func (b *Bridge) stopWorkspaces() {
	b.mu.Lock()
	running := b.workspaces
	b.workspaces = map[string]*syncsvc.Workspace{}
	b.mu.Unlock()
	for _, w := range running {
		w.Stop()
	}
	b.stopAssignments()
}

// SignOut stops every sync loop, revokes the session and forgets the cached /me and the
// last sign-in, so the sign-in screen shows no expired line.
func (b *Bridge) SignOut() error {
	b.stopWorkspaces()
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	err := b.auth.SignOut(ctx)
	if cerr := b.store.ClearMe(ctx); err == nil {
		err = cerr
	}
	if cerr := b.store.ClearLastSignIn(ctx); err == nil {
		err = cerr
	}
	return toError(err)
}

func (b *Bridge) Snapshot(workspaceID string) (json.RawMessage, error) {
	w, err := b.workspace(workspaceID)
	if err != nil {
		return nil, toError(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	snap, err := w.Snapshot(ctx)
	if err != nil {
		return nil, toError(err)
	}
	b.setActive(workspaceID)
	_ = b.store.TouchWorkspace(ctx, workspaceID, time.Now()) // best effort: Recent only orders by it
	return snap, nil
}

func (b *Bridge) Mutate(workspaceID, opsJSON string) error {
	var ops []json.RawMessage
	if err := json.Unmarshal([]byte(opsJSON), &ops); err != nil {
		return &Error{Code: "bad_request", Message: "ops must be a JSON array"}
	}
	w, err := b.workspace(workspaceID)
	if err != nil {
		return toError(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	return toError(w.Mutate(ctx, ops))
}

func (b *Bridge) PublishPresence(workspaceID, presenceJSON string) error {
	var fields map[string]any
	if err := json.Unmarshal([]byte(presenceJSON), &fields); err != nil || fields == nil {
		return &Error{Code: "bad_request", Message: "presence must be a JSON object"}
	}
	w, err := b.workspace(workspaceID)
	if err != nil {
		return toError(err)
	}
	w.PublishPresence(json.RawMessage(presenceJSON))
	return nil
}

func (b *Bridge) Typing(workspaceID, threadID string) error {
	w, err := b.workspace(workspaceID)
	if err != nil {
		return toError(err)
	}
	w.Typing(threadID)
	return nil
}

// Resume replays what the frontend is missing after lastSeq and starts syncing.
func (b *Bridge) Resume(workspaceID string, lastSeq int64) error {
	w, err := b.workspace(workspaceID)
	if err != nil {
		return toError(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	return toError(w.Resume(ctx, lastSeq))
}

func (b *Bridge) ListMembers(orgID string) (json.RawMessage, error) {
	return b.org(http.MethodGet, "/v1/orgs/"+url.PathEscape(orgID)+"/members", nil)
}

func (b *Bridge) ListAgents(orgID string) (json.RawMessage, error) {
	return b.org(http.MethodGet, "/v1/orgs/"+url.PathEscape(orgID)+"/agents", nil)
}

// CreateAgent creates an org agent and refreshes every open workspace: agents are not
// op-driven, so the snapshot is the only way the frontend learns about them.
func (b *Bridge) CreateAgent(orgID, inputJSON string) (json.RawMessage, error) {
	var input map[string]any
	if err := json.Unmarshal([]byte(inputJSON), &input); err != nil || input == nil {
		return nil, &Error{Code: "bad_request", Message: "agent must be a JSON object"}
	}
	out, err := b.org(http.MethodPost, "/v1/orgs/"+url.PathEscape(orgID)+"/agents", input)
	if err != nil {
		return nil, err
	}
	b.refreshWorkspaces()
	return out, nil
}

func (b *Bridge) org(method, path string, body any) (json.RawMessage, error) {
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	var out json.RawMessage
	if err := b.auth.Do(ctx, method, path, body, &out); err != nil {
		return nil, toError(err)
	}
	return out, nil
}

func (b *Bridge) refreshWorkspaces() {
	b.mu.Lock()
	open := make([]*syncsvc.Workspace, 0, len(b.workspaces))
	for _, w := range b.workspaces {
		open = append(open, w)
	}
	b.mu.Unlock()
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	for _, w := range open {
		// Best effort: the agent exists already; a failed refresh heals on the next resync.
		_ = w.Refresh(ctx)
	}
}

// workspace returns the sync service for id, creating it on first use.
func (b *Bridge) workspace(id string) (*syncsvc.Workspace, error) {
	if id == "" {
		return nil, &Error{Code: "bad_request", Message: "workspace id is required"}
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	if w, ok := b.workspaces[id]; ok {
		return w, nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	device, err := b.store.Device(ctx)
	if err != nil {
		return nil, err
	}
	w := syncsvc.New(syncsvc.Config{
		WorkspaceID: id,
		ServerURL:   b.serverURL,
		ClientID:    device.ID,
		Store:       b.store,
		API:         b.auth,
		Emit:        b.emit,
		OnSignedOut: func() { go b.sessionExpired() },
	})
	b.workspaces[id] = w
	return w, nil
}

// unreachable reports a failure to talk to the server at all, as opposed to an answer
// from it (HTTP error) or a session it refused.
func unreachable(err error) bool {
	var he *auth.HTTPError
	return !errors.As(err, &he) && !errors.Is(err, auth.ErrSignedOut)
}

func (b *Bridge) hasStoredSession() bool {
	_, err := b.auth.Keychain.Get()
	return err == nil
}
