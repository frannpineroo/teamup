package assignwatch

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/frannpineroo/teamup/desktop/internal/auth"
	"github.com/frannpineroo/teamup/desktop/internal/localstore"
)

const me = "user-1"

type page struct {
	ops     []string
	head    int64
	hasMore bool
}

// fakeAPI serves ops per workspace: pages in order, or the last one forever.
type fakeAPI struct {
	mu      sync.Mutex
	pages   map[string][]page
	errs    map[string]error
	members string
	calls   []string
}

func (f *fakeAPI) Do(_ context.Context, method, path string, _, out any) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls = append(f.calls, path)
	ws := strings.Split(path, "/")[3]
	if err := f.errs[ws]; err != nil {
		return err
	}
	if strings.HasSuffix(path, "/members") {
		if f.members == "" {
			return errors.New("no members")
		}
		return json.Unmarshal([]byte(f.members), out)
	}
	pages := f.pages[ws]
	if len(pages) == 0 {
		return json.Unmarshal([]byte(`{"ops":[],"seq":0,"hasMore":false}`), out)
	}
	p := pages[0]
	if len(pages) > 1 {
		f.pages[ws] = pages[1:]
	}
	body, _ := json.Marshal(map[string]any{"ops": rawOps(p.ops), "seq": p.head, "hasMore": p.hasMore})
	return json.Unmarshal(body, out)
}

func (f *fakeAPI) called() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]string(nil), f.calls...)
}

func rawOps(ops []string) []json.RawMessage {
	out := []json.RawMessage{}
	for _, o := range ops {
		out = append(out, json.RawMessage(o))
	}
	return out
}

func assignOp(seq int, task, assignee, actor string) string {
	return fmt.Sprintf(`{"seq":%d,"op":"task.assign","entityId":%q,"actorId":%q,"at":"2026-11-02T12:00:00Z","payload":{"actorId":%q,"actorKind":"user"}}`, seq, task, actor, assignee)
}

func createOp(seq int, task, title, actor string, assignees string) string {
	return fmt.Sprintf(`{"seq":%d,"op":"task.create","entityId":%q,"actorId":%q,"at":"2026-11-02T12:00:00Z","payload":{"title":%q,"assigneeIds":%s}}`, seq, task, actor, title, assignees)
}

type harness struct {
	w       *Watcher
	api     *fakeAPI
	store   *localstore.SQLite
	emitted chan localstore.Assignment
}

func newHarness(t *testing.T, workspaces ...string) *harness {
	t.Helper()
	st, err := localstore.OpenSQLite(filepath.Join(t.TempDir(), "teamup.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	api := &fakeAPI{pages: map[string][]page{}, errs: map[string]error{}}
	h := &harness{api: api, store: st, emitted: make(chan localstore.Assignment, 64)}
	h.w = &Watcher{API: api, Store: st, Interval: time.Hour,
		Emit: func(a localstore.Assignment) { h.emitted <- a },
		Me: func(context.Context) (string, []Workspace, error) {
			var list []Workspace
			for _, id := range workspaces {
				list = append(list, Workspace{ID: id, Name: id})
			}
			return me, list, nil
		},
	}
	return h
}

func (h *harness) cursor(t *testing.T, ws string, want int64) {
	t.Helper()
	got, ok, err := h.store.AssignmentCursor(context.Background(), ws)
	if err != nil || !ok || got != want {
		t.Fatalf("cursor of %s = %d, %v, %v; want %d", ws, got, ok, err, want)
	}
}

func (h *harness) noEmit(t *testing.T) {
	t.Helper()
	select {
	case a := <-h.emitted:
		t.Fatalf("emitted %+v", a)
	default:
	}
}

func (h *harness) setCursor(t *testing.T, ws string, seq int64) {
	t.Helper()
	if err := h.store.SetAssignmentCursor(context.Background(), ws, seq); err != nil {
		t.Fatal(err)
	}
}

func TestFirstCheckOnlySetsTheCursor(t *testing.T) {
	h := newHarness(t, "ws")
	h.api.pages["ws"] = []page{{ops: []string{assignOp(1, "t", me, "user-2")}, head: 40, hasMore: true}}
	h.w.Check(context.Background())
	h.noEmit(t)
	h.cursor(t, "ws", 40)
	if got := h.api.called(); len(got) != 1 || !strings.Contains(got[0], "since=0&limit=1") {
		t.Fatalf("calls = %v", got)
	}
}

func TestAssignToMeIsReported(t *testing.T) {
	h := newHarness(t, "ws")
	h.setCursor(t, "ws", 40)
	h.api.members = `{"members":[{"user":{"id":"user-2","name":"Ana"},"role":"member"}]}`
	h.api.pages["ws"] = []page{{ops: []string{assignOp(41, "t", me, "user-2")}, head: 41}}
	h.w.Check(context.Background())
	a := <-h.emitted
	if a.WorkspaceID != "ws" || a.TaskID != "t" || a.ActorID != "user-2" || a.ActorName != "Ana" || a.OpSeq != 41 || a.TaskTitle != "" {
		t.Fatalf("emitted %+v", a)
	}
	unseen, _ := h.store.UnseenAssignments(context.Background())
	if len(unseen) != 1 || unseen[0] != a {
		t.Fatalf("unseen = %+v", unseen)
	}
	h.cursor(t, "ws", 41)
}

func TestCreateWithMeAsAssignee(t *testing.T) {
	h := newHarness(t, "ws")
	h.setCursor(t, "ws", 40)
	h.api.pages["ws"] = []page{{ops: []string{
		createOp(41, "t", "Login", "user-2", `["user-3","user-1"]`),
		createOp(42, "other", "Other", "user-2", `["user-3"]`),
	}, head: 42}}
	h.w.Check(context.Background())
	a := <-h.emitted
	if a.TaskTitle != "Login" || a.TaskID != "t" || a.ActorName != "" {
		t.Fatalf("emitted %+v", a)
	}
	h.noEmit(t)
}

func TestMyOwnAssignmentsAreIgnored(t *testing.T) {
	h := newHarness(t, "ws")
	h.setCursor(t, "ws", 40)
	h.api.pages["ws"] = []page{{ops: []string{
		assignOp(41, "t", me, me),
		createOp(42, "u", "Mine", me, `["user-1"]`),
		assignOp(43, "v", "user-3", "user-2"),
	}, head: 43}}
	h.w.Check(context.Background())
	h.noEmit(t)
	h.cursor(t, "ws", 43)
}

func TestPagesUntilNoMore(t *testing.T) {
	h := newHarness(t, "ws")
	h.setCursor(t, "ws", 40)
	h.api.pages["ws"] = []page{
		{ops: []string{assignOp(41, "a", me, "user-2")}, head: 99, hasMore: true},
		{ops: []string{assignOp(50, "b", me, "user-2")}, head: 99},
	}
	h.w.Check(context.Background())
	if (<-h.emitted).TaskID != "a" || (<-h.emitted).TaskID != "b" {
		t.Fatal("wrong order")
	}
	var ops []string
	for _, c := range h.api.called() {
		if strings.Contains(c, "/ops") {
			ops = append(ops, c)
		}
	}
	if len(ops) != 2 || !strings.Contains(ops[0], "since=40&limit=500") || !strings.Contains(ops[1], "since=41&limit=500") {
		t.Fatalf("ops calls = %v", ops)
	}
	h.cursor(t, "ws", 50)
}

func TestNoVisibleOpsKeepTheCursor(t *testing.T) {
	h := newHarness(t, "ws")
	h.setCursor(t, "ws", 40)
	h.api.pages["ws"] = []page{{head: 60}}
	h.w.Check(context.Background())
	h.cursor(t, "ws", 40)
}

func TestNetworkErrorKeepsCursors(t *testing.T) {
	h := newHarness(t, "a", "b")
	h.setCursor(t, "a", 10)
	h.setCursor(t, "b", 20)
	h.api.errs["a"] = errors.New("connection refused")
	h.api.pages["b"] = []page{{ops: []string{assignOp(21, "t", me, "user-2")}, head: 21}}
	h.w.Check(context.Background())
	h.noEmit(t)
	h.cursor(t, "a", 10)
	h.cursor(t, "b", 20)
}

func TestForbiddenDropsTheCursor(t *testing.T) {
	for _, status := range []int{http.StatusForbidden, http.StatusNotFound} {
		h := newHarness(t, "gone", "b")
		h.setCursor(t, "gone", 10)
		h.setCursor(t, "b", 20)
		h.api.errs["gone"] = &auth.HTTPError{Status: status, Code: "forbidden"}
		h.api.pages["b"] = []page{{ops: []string{assignOp(21, "t", me, "user-2")}, head: 21}}
		h.w.Check(context.Background())
		if _, ok, _ := h.store.AssignmentCursor(context.Background(), "gone"); ok {
			t.Fatalf("status %d kept the cursor", status)
		}
		if (<-h.emitted).TaskID != "t" {
			t.Fatal("the next project was not read")
		}
	}
}

func TestMeFailingChangesNothing(t *testing.T) {
	h := newHarness(t, "ws")
	h.w.Me = func(context.Context) (string, []Workspace, error) { return "", nil, errors.New("offline") }
	h.w.Check(context.Background())
	if got := h.api.called(); len(got) != 0 {
		t.Fatalf("calls = %v", got)
	}
}

func TestRunWaitsForTheFirstPoke(t *testing.T) {
	h := newHarness(t, "ws")
	h.setCursor(t, "ws", 40)
	h.api.pages["ws"] = []page{{ops: []string{assignOp(41, "t", me, "user-2")}, head: 41}}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { defer close(done); h.w.Run(ctx) }()
	defer func() { cancel(); <-done }()

	// Nobody may be listening yet: an assignment emitted now would be lost with the cursor moved.
	time.Sleep(50 * time.Millisecond)
	if got := h.api.called(); len(got) != 0 {
		t.Fatalf("checked before anyone asked: %v", got)
	}
	h.w.Poke()
	select {
	case a := <-h.emitted:
		if a.TaskID != "t" {
			t.Fatalf("emitted %+v", a)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("Poke did not check")
	}
}
