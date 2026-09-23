// Package e2e runs the desktop sync stack against the real server binary: two devices,
// one workspace, the outbox drained on connect and the visibility rule enforced.
package e2e

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/frannpineroo/teamup/desktop/internal/auth"
	"github.com/frannpineroo/teamup/desktop/internal/localstore"
	"github.com/frannpineroo/teamup/desktop/internal/syncsvc"
)

// workspaceID is the seeded demo workspace (server/internal/seed).
const workspaceID = "fintech-payments"

const waitTimeout = 15 * time.Second

var ctx = context.Background()

func TestTwoDevicesConverge(t *testing.T) {
	if testing.Short() {
		t.Skip("builds and runs the real server")
	}
	base := startServer(t)
	a := device(t, base, "francisco")
	b := device(t, base, "martin")
	wsA, recA := workspace(t, base, a)
	wsB, recB := workspace(t, base, b)
	must(t, wsB.Resume(ctx, 0))
	recB.waitStatus(t, "live")

	// A mutates before connecting (offline outbox), then resumes.
	must(t, wsA.Mutate(ctx, []json.RawMessage{
		taskCreate("op-e2e-task", "task-e2e", "From desktop A"),
		threadCreatePrivate("op-e2e-th", "thread-e2e"),
		messageCreate("op-e2e-msg", "msg-e2e", "thread-e2e", "secret"),
	}))
	must(t, wsA.Resume(ctx, 0))
	recA.waitStatus(t, "live")

	recB.waitOpID(t, "op-e2e-task")
	recA.waitOpID(t, "op-e2e-msg") // the author sees its own private ops echoed by the server
	if recB.sawOpID("op-e2e-th") || recB.sawOpID("op-e2e-msg") {
		t.Fatal("private thread ops leaked to another member")
	}
}

// startServer builds server/cmd/server and runs it on a free loopback port with the
// in-memory store and no OAuth, which enables dev-login and the demo seed.
func startServer(t *testing.T) string {
	t.Helper()
	bin := filepath.Join(t.TempDir(), "teamup-server")
	build := exec.Command("go", "build", "-o", bin, "./cmd/server")
	build.Dir = filepath.Join("..", "..", "..", "server")
	if out, err := build.CombinedOutput(); err != nil {
		t.Fatalf("build server: %v\n%s", err, out)
	}

	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	addr := l.Addr().String()
	_ = l.Close()
	base := "http://" + addr

	var logs bytes.Buffer
	cmd := exec.Command(bin)
	cmd.Env = []string{
		"PATH=" + os.Getenv("PATH"),
		"HOME=" + os.Getenv("HOME"),
		"TEAMUP_ADDR=" + addr,
		"TEAMUP_PUBLIC_URL=" + base,
	}
	cmd.Stdout, cmd.Stderr = &logs, &logs
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = cmd.Process.Kill()
		_ = cmd.Wait()
		if t.Failed() {
			t.Logf("server output:\n%s", logs.String())
		}
	})

	deadline := time.Now().Add(waitTimeout)
	for {
		resp, err := http.Get(base + "/health")
		if err == nil {
			_ = resp.Body.Close()
			if resp.StatusCode == http.StatusOK {
				return base
			}
		}
		if time.Now().After(deadline) {
			t.Fatalf("server did not become healthy: %v", err)
		}
		time.Sleep(50 * time.Millisecond)
	}
}

// device signs userID in through dev-login and returns a restored auth.Client whose
// refresh token lives in an in-memory keychain.
func device(t *testing.T, base, userID string) *auth.Client {
	t.Helper()
	deviceID := "dev-e2e-" + userID
	body, _ := json.Marshal(map[string]string{"userId": userID, "deviceId": deviceID})
	resp, err := http.Post(base+"/v1/auth/dev-login", "application/json", bytes.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var tok struct {
		RefreshToken string `json:"refreshToken"`
	}
	if resp.StatusCode != http.StatusOK || json.NewDecoder(resp.Body).Decode(&tok) != nil || tok.RefreshToken == "" {
		t.Fatalf("dev-login %s: status %d", userID, resp.StatusCode)
	}
	kc := &auth.MemKeychain{}
	must(t, kc.Set(tok.RefreshToken))
	c := &auth.Client{BaseURL: base, HTTP: &http.Client{Timeout: 10 * time.Second}, Keychain: kc, DeviceID: deviceID}
	if ok, err := c.Restore(ctx); !ok || err != nil {
		t.Fatalf("restore %s = %v, %v", userID, ok, err)
	}
	return c
}

// workspace opens a fresh local store for the device and wires a Workspace to it.
func workspace(t *testing.T, base string, c *auth.Client) (*syncsvc.Workspace, *recorder) {
	t.Helper()
	st, err := localstore.OpenSQLite(filepath.Join(t.TempDir(), "teamup.db"))
	if err != nil {
		t.Fatal(err)
	}
	rec := newRecorder()
	w := syncsvc.New(syncsvc.Config{
		WorkspaceID: workspaceID,
		ServerURL:   base,
		ClientID:    c.DeviceID,
		Store:       st,
		API:         c,
		Emit:        rec,
	})
	t.Cleanup(func() {
		w.Stop()
		_ = st.Close()
	})
	return w, rec
}

func op(id, kind, entityID string, payload map[string]any) json.RawMessage {
	b, err := json.Marshal(map[string]any{"id": id, "op": kind, "entityId": entityID, "payload": payload})
	if err != nil {
		panic(err)
	}
	return b
}

func taskCreate(id, taskID, title string) json.RawMessage {
	return op(id, "task.create", taskID, map[string]any{"title": title})
}

func threadCreatePrivate(id, threadID string) json.RawMessage {
	return op(id, "thread.create", threadID, map[string]any{"kind": "chat", "title": "Private", "visibility": "private"})
}

func messageCreate(id, messageID, threadID, body string) json.RawMessage {
	return op(id, "message.create", messageID, map[string]any{"threadId": threadID, "body": body, "authorKind": "user"})
}

// recorder is the Emitter: it keeps every event and lets a test wait for one.
type recorder struct {
	mu     sync.Mutex
	events []event
	notify chan struct{}
}

type event struct {
	name string
	data any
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

func (r *recorder) wait(t *testing.T, what string, match func(event) bool) {
	t.Helper()
	deadline := time.After(waitTimeout)
	for {
		if r.any(match) {
			return
		}
		select {
		case <-r.notify:
		case <-time.After(20 * time.Millisecond):
		case <-deadline:
			r.mu.Lock()
			defer r.mu.Unlock()
			t.Fatalf("timed out waiting for %s; events: %s", what, fmt.Sprint(r.events))
		}
	}
}

func (r *recorder) any(match func(event) bool) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, e := range r.events {
		if match(e) {
			return true
		}
	}
	return false
}

func (r *recorder) waitStatus(t *testing.T, status string) {
	t.Helper()
	r.wait(t, "status "+status, func(e event) bool {
		s, ok := e.data.(syncsvc.Status)
		return e.name == syncsvc.EventStatus && ok && s.Status == status
	})
}

// waitOpID waits for the op as the server sent it (with a seq), not the outbox replay.
func (r *recorder) waitOpID(t *testing.T, id string) {
	t.Helper()
	r.wait(t, "op "+id, func(e event) bool { return e.name == syncsvc.EventOps && hasOp(e.data, id) })
}

func (r *recorder) sawOpID(id string) bool {
	return r.any(func(e event) bool { return e.name == syncsvc.EventOps && hasOp(e.data, id) })
}

func hasOp(data any, id string) bool {
	ops, _ := data.([]json.RawMessage)
	for _, raw := range ops {
		var head struct {
			ID  string `json:"id"`
			Seq int64  `json:"seq"`
		}
		if json.Unmarshal(raw, &head) == nil && head.ID == id && head.Seq > 0 {
			return true
		}
	}
	return false
}

func must(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}
