package syncsvc_test

import (
	"context"
	"encoding/json"
	"net/http"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/frannpineroo/teamup/desktop/internal/auth"
	"github.com/frannpineroo/teamup/desktop/internal/fakeserver"
	"github.com/frannpineroo/teamup/desktop/internal/localstore"
	"github.com/frannpineroo/teamup/desktop/internal/syncsvc"
)

var ctx = context.Background()

const waitTimeout = 5 * time.Second

type event struct {
	name string
	data any
}

// recorder is the Emitter under test. Waits scan forward from a cursor, so a test can
// assert an ordered sequence of events.
type recorder struct {
	mu     sync.Mutex
	events []event
	cursor int
	sleeps []time.Duration
	notify chan struct{}
}

func newRecorder() *recorder { return &recorder{notify: make(chan struct{}, 1)} }

func (r *recorder) Emit(name string, data any) {
	r.mu.Lock()
	r.events = append(r.events, event{name, data})
	r.mu.Unlock()
	select {
	case r.notify <- struct{}{}:
	default:
	}
}

func (r *recorder) sleep(ctx context.Context, d time.Duration) error {
	r.mu.Lock()
	r.sleeps = append(r.sleeps, d)
	r.mu.Unlock()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-time.After(time.Millisecond):
		return nil
	}
}

func (r *recorder) sleepCount() int {
	r.mu.Lock()
	defer r.mu.Unlock()
	return len(r.sleeps)
}

// waitFor returns the first event after the cursor that matches, and moves the cursor past it.
func (r *recorder) waitFor(t *testing.T, what string, match func(event) bool) event {
	t.Helper()
	deadline := time.After(waitTimeout)
	for {
		r.mu.Lock()
		for i := r.cursor; i < len(r.events); i++ {
			if match(r.events[i]) {
				r.cursor = i + 1
				e := r.events[i]
				r.mu.Unlock()
				return e
			}
		}
		r.mu.Unlock()
		select {
		case <-r.notify:
		case <-time.After(10 * time.Millisecond):
		case <-deadline:
			r.mu.Lock()
			defer r.mu.Unlock()
			t.Fatalf("timed out waiting for %s; events: %v", what, r.events)
		}
	}
}

func (r *recorder) waitStatus(t *testing.T, status string) syncsvc.Status {
	t.Helper()
	e := r.waitFor(t, "status "+status, func(e event) bool {
		s, ok := e.data.(syncsvc.Status)
		return e.name == syncsvc.EventStatus && ok && s.Status == status
	})
	return e.data.(syncsvc.Status)
}

func (r *recorder) waitEvent(t *testing.T, name string) any {
	t.Helper()
	return r.waitFor(t, name, func(e event) bool { return e.name == name }).data
}

// opIDs returns the ids of every op emitted under name so far, in order.
func (r *recorder) opIDs(name string) []string {
	r.mu.Lock()
	defer r.mu.Unlock()
	var ids []string
	for _, e := range r.events {
		if e.name != name {
			continue
		}
		ops, _ := e.data.([]json.RawMessage)
		for _, op := range ops {
			ids = append(ids, idOf(op))
		}
	}
	return ids
}

func idOf(op json.RawMessage) string {
	var head struct {
		ID string `json:"id"`
	}
	_ = json.Unmarshal(op, &head)
	return head.ID
}

func containsID(data any, id string) bool {
	ops, _ := data.([]json.RawMessage)
	for _, op := range ops {
		if idOf(op) == id {
			return true
		}
	}
	return false
}

func raw(s string) json.RawMessage { return json.RawMessage(s) }

func openStore(t *testing.T) *localstore.SQLite {
	t.Helper()
	st, err := localstore.OpenSQLite(filepath.Join(t.TempDir(), "teamup.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	return st
}

func signedIn(t *testing.T, srv *fakeserver.Server) *auth.Client {
	t.Helper()
	kc := &auth.MemKeychain{}
	if err := kc.Set(srv.IssueRefreshToken()); err != nil {
		t.Fatal(err)
	}
	c := &auth.Client{BaseURL: srv.URL, HTTP: &http.Client{Timeout: 5 * time.Second}, Keychain: kc, DeviceID: "dev-test"}
	if ok, err := c.Restore(ctx); !ok || err != nil {
		t.Fatalf("restore = %v, %v", ok, err)
	}
	return c
}

func newWorkspace(t *testing.T, srv *fakeserver.Server, st localstore.Store, rec *recorder, opts ...func(*syncsvc.Config)) *syncsvc.Workspace {
	t.Helper()
	cfg := syncsvc.Config{
		WorkspaceID: "ws",
		ServerURL:   srv.URL,
		ClientID:    "dev-test",
		Store:       st,
		API:         signedIn(t, srv),
		Emit:        rec,
		Backoff:     &syncsvc.Backoff{Min: time.Second, Max: 30 * time.Second, Rand: func() float64 { return 1 }},
		Sleep:       rec.sleep,
	}
	for _, opt := range opts {
		opt(&cfg)
	}
	w := syncsvc.New(cfg)
	t.Cleanup(w.Stop)
	return w
}

// setup wires a fake server, a real SQLite store, a signed-in client and a Workspace.
func setup(t *testing.T, opts ...func(*syncsvc.Config)) (*fakeserver.Server, *syncsvc.Workspace, *recorder, *localstore.SQLite) {
	t.Helper()
	srv := fakeserver.New(t)
	st := openStore(t)
	rec := newRecorder()
	return srv, newWorkspace(t, srv, st, rec, opts...), rec, st
}

func must(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func hasSubstring(b []byte, sub string) bool { return strings.Contains(string(b), sub) }
