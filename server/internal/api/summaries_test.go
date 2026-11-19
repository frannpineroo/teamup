package api_test

import (
	"bytes"
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket/wsjson"

	"github.com/frannpineroo/teamup/server/internal/api"
	"github.com/frannpineroo/teamup/server/internal/auth"
	"github.com/frannpineroo/teamup/server/internal/config"
	"github.com/frannpineroo/teamup/server/internal/crypto"
	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/store"
	"github.com/frannpineroo/teamup/server/internal/store/memstore"
	"github.com/frannpineroo/teamup/server/internal/testfixture"
	"github.com/frannpineroo/teamup/server/internal/ws"
)

// summariesHarness is newHarness with the summaries feature switched on or off.
func summariesHarness(t *testing.T, enabled bool) *harness {
	return summariesHarnessOpts(t, enabled, nil)
}

func summariesHarnessOpts(t *testing.T, enabled bool, onRead func(string)) *harness {
	t.Helper()
	cfg := &config.Config{
		JWTSecret:     []byte("test-secret-that-is-at-least-32-bytes!"),
		EncryptionKey: bytes.Repeat([]byte{7}, 32),
		PublicURL:     "http://server.test",
	}
	st := memstore.New()
	if err := testfixture.Load(context.Background(), st, time.Now()); err != nil {
		t.Fatal(err)
	}
	cipher, err := crypto.NewCipher(cfg.EncryptionKey)
	if err != nil {
		t.Fatal(err)
	}
	h := &harness{t: t, store: st, tokens: auth.NewTokenIssuer(cfg.JWTSecret), cipher: cipher,
		now: time.Now().UTC(), mail: &fakeMailer{}}
	h.hub = ws.New(st)
	h.hub.Features = ws.Features{Summaries: enabled, SummarySendCode: enabled}
	srv, err := api.New(api.Deps{Config: cfg, Store: st, Tokens: h.tokens, Cipher: cipher,
		Logger: slog.New(slog.NewTextHandler(io.Discard, nil)), Hub: h.hub, Mailer: h.mail,
		SummariesEnabled: enabled, OnSummariesRead: onRead})
	if err != nil {
		t.Fatal(err)
	}
	h.server = httptest.NewServer(srv.Handler())
	t.Cleanup(h.server.Close)
	h.client = &http.Client{}
	return h
}

func putSummary(t *testing.T, h *harness, s domain.Summary) {
	t.Helper()
	s.WorkspaceID = testfixture.WorkspaceID
	if s.ID == "" {
		s.ID = "sum-" + string(s.Scope) + "-" + s.SubjectID
	}
	if err := h.store.PutSummary(context.Background(), &s); err != nil {
		t.Fatal(err)
	}
}

func sumURL(rest string) string {
	return "/v1/workspaces/" + testfixture.WorkspaceID + "/summaries" + rest
}

func TestGetSummariesShape(t *testing.T) {
	h := summariesHarness(t, true)
	tok := h.tokenFor(testfixture.DefaultUserID)
	gen := time.Date(2026, 11, 19, 10, 0, 0, 0, time.UTC)
	model := "fake"
	h.expect(h.do("POST", "/v1/workspaces/"+testfixture.WorkspaceID+"/mutations", tok, map[string]any{
		"clientId": "web",
		"ops": []any{
			map[string]any{"id": "op-summary-task", "op": "task.create", "entityId": "task-summary", "payload": map[string]any{"title": "Summary task", "branch": "feat/sync"}},
			map[string]any{"id": "op-summary-run", "op": "agent.run.start", "entityId": "run-1", "payload": map[string]any{"cli": "claude", "taskId": "task-summary"}},
		},
	}), 200)
	putSummary(t, h, domain.Summary{Scope: domain.SummaryScopeTeam, SubjectID: testfixture.WorkspaceID,
		Headline: "Team is fine", Status: domain.SummaryFresh, GeneratedAt: &gen, Model: &model,
		Bullets: []domain.SummaryBullet{{Text: "b1", Source: domain.SummarySource{Type: "task", ID: "t1"}}}})
	// Created by MarkSummariesStale: never generated, so it must not leak a null array.
	putSummary(t, h, domain.Summary{Scope: domain.SummaryScopeBranch, SubjectID: "feat/sync", Status: domain.SummaryStale})
	putSummary(t, h, domain.Summary{Scope: domain.SummaryScopeAgent, SubjectID: "run-1", Headline: "Agent", Status: domain.SummaryFresh, GeneratedAt: &gen})

	res := h.expect(h.do("GET", sumURL(""), tok, nil), 200)
	if res.body["enabled"] != true {
		t.Fatalf("enabled = %v", res.body["enabled"])
	}
	team, _ := res.body["team"].(map[string]any)
	if team["scope"] != "team" || team["subjectId"] != testfixture.WorkspaceID || team["headline"] != "Team is fine" ||
		team["status"] != "fresh" || team["model"] != "fake" || team["generatedAt"] != "2026-11-19T10:00:00Z" {
		t.Fatalf("team = %v", team)
	}
	if b, _ := team["bullets"].([]any); len(b) != 1 {
		t.Fatalf("team bullets = %v", team["bullets"])
	}
	branches, _ := res.body["branches"].([]any)
	if len(branches) != 1 {
		t.Fatalf("branches = %v", res.body["branches"])
	}
	br := branches[0].(map[string]any)
	if br["headline"] != "" || br["generatedAt"] != nil {
		t.Fatalf("branch = %v", br)
	}
	if bl, ok := br["bullets"].([]any); !ok || len(bl) != 0 {
		t.Fatalf("branch bullets = %#v", br["bullets"])
	}
	if agents, _ := res.body["agents"].([]any); len(agents) != 1 {
		t.Fatalf("agents = %v", res.body["agents"])
	} else {
		agent := agents[0].(map[string]any)
		if agent["agentStatus"] != "running" || agent["taskId"] != "task-summary" {
			t.Fatalf("agent metadata = %v", agent)
		}
	}
	if att, ok := res.body["attention"].([]any); !ok {
		t.Fatalf("attention = %#v", res.body["attention"])
	} else {
		_ = att
	}
}

func TestGetSummariesNotMember(t *testing.T) {
	h := summariesHarness(t, true)
	if err := h.store.CreateUser(context.Background(), &domain.User{ID: "outsider", Email: "o@teamup.dev", Name: "o", CreatedAt: time.Now()}); err != nil {
		t.Fatal(err)
	}
	tok := h.tokenFor("outsider")
	for _, p := range []string{"", "/team", "/branches/x", "/agents/x"} {
		res := h.do("GET", sumURL(p), tok, nil)
		if res.status != 403 {
			t.Fatalf("%q status %d", p, res.status)
		}
	}
}

func TestGetBranchSummaryWithSlash(t *testing.T) {
	h := summariesHarness(t, true)
	tok := h.tokenFor(testfixture.DefaultUserID)
	gen := time.Now().UTC()
	putSummary(t, h, domain.Summary{Scope: domain.SummaryScopeBranch, SubjectID: "feat/sync", Headline: "Sync", Status: domain.SummaryFresh, GeneratedAt: &gen})
	for _, p := range []string{"/branches/feat/sync", "/branches/feat%2Fsync", "/branches/" + url.PathEscape("feat/sync")} {
		res := h.expect(h.do("GET", sumURL(p), tok, nil), 200)
		if res.body["subjectId"] != "feat/sync" || res.body["headline"] != "Sync" {
			t.Fatalf("%s body = %v", p, res.body)
		}
	}
	h.expect(h.do("GET", sumURL("/branches/nope"), tok, nil), 404)
}

func TestGetTeamAndAgentSummary(t *testing.T) {
	h := summariesHarness(t, true)
	tok := h.tokenFor(testfixture.DefaultUserID)
	gen := time.Now().UTC()
	h.expect(h.do("GET", sumURL("/team"), tok, nil), 404)
	putSummary(t, h, domain.Summary{Scope: domain.SummaryScopeTeam, SubjectID: testfixture.WorkspaceID, Headline: "T", Status: domain.SummaryFresh, GeneratedAt: &gen})
	putSummary(t, h, domain.Summary{Scope: domain.SummaryScopeAgent, SubjectID: "run-1", Headline: "A", Status: domain.SummaryFresh, GeneratedAt: &gen})
	if res := h.expect(h.do("GET", sumURL("/team"), tok, nil), 200); res.body["headline"] != "T" {
		t.Fatalf("team = %v", res.body)
	}
	if res := h.expect(h.do("GET", sumURL("/agents/run-1"), tok, nil), 200); res.body["headline"] != "A" {
		t.Fatalf("agent = %v", res.body)
	}
	h.expect(h.do("GET", sumURL("/agents/none"), tok, nil), 404)
}

func TestSummariesDisabledEmpty(t *testing.T) {
	h := summariesHarness(t, false)
	tok := h.tokenFor(testfixture.DefaultUserID)
	res := h.expect(h.do("GET", sumURL(""), tok, nil), 200)
	if res.body["enabled"] != false {
		t.Fatalf("body = %v", res.body)
	}
	if v, present := res.body["team"]; !present || v != nil {
		t.Fatalf("team = %#v", v)
	}
	for _, k := range []string{"attention", "branches", "agents"} {
		if a, ok := res.body[k].([]any); !ok || len(a) != 0 {
			t.Fatalf("%s = %#v", k, res.body[k])
		}
	}
	for _, p := range []string{"/team", "/branches/x", "/agents/x"} {
		h.expect(h.do("GET", sumURL(p), tok, nil), 404)
	}
}

func TestSummaryFrameBroadcast(t *testing.T) {
	h := summariesHarness(t, true)
	tok := h.tokenFor(testfixture.DefaultUserID)
	c := dialStream(t, h, tok)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := wsjson.Write(ctx, c, map[string]any{"type": "hello", "clientId": "web", "lastSeq": 999999}); err != nil {
		t.Fatal(err)
	}
	readJSON(t, c) // welcome

	gen := time.Date(2026, 11, 19, 10, 0, 0, 0, time.UTC)
	h.hub.BroadcastFrame(testfixture.WorkspaceID, api.SummaryFrame(domain.Summary{
		Scope: domain.SummaryScopeBranch, SubjectID: "feat/sync", Status: domain.SummaryFresh, GeneratedAt: &gen}))
	f := readJSON(t, c)
	if f["type"] != "summary" || f["scope"] != "branch" || f["subjectId"] != "feat/sync" ||
		f["status"] != "fresh" || f["generatedAt"] != "2026-11-19T10:00:00Z" {
		t.Fatalf("frame = %v", f)
	}
	if _, has := f["headline"]; has {
		t.Fatalf("frame carries content: %v", f)
	}
	// Stale frames for never-generated summaries carry a null generatedAt.
	h.hub.BroadcastFrame(testfixture.WorkspaceID, api.SummaryFrame(domain.Summary{
		Scope: domain.SummaryScopeTeam, SubjectID: "w", Status: domain.SummaryStale}))
	if f := readJSON(t, c); f["status"] != "stale" || f["generatedAt"] != nil {
		t.Fatalf("frame = %v", f)
	}
}

func TestWelcomeFeatures(t *testing.T) {
	for _, on := range []bool{true, false} {
		h := summariesHarness(t, on)
		tok := h.tokenFor(testfixture.DefaultUserID)
		c := dialStream(t, h, tok)
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		if err := wsjson.Write(ctx, c, map[string]any{"type": "hello", "clientId": "web", "lastSeq": 0}); err != nil {
			t.Fatal(err)
		}
		cancel()
		w := readJSON(t, c)
		feat, _ := w["features"].(map[string]any)
		if w["type"] != "welcome" || feat["summaries"] != on || feat["summarySendCode"] != on {
			t.Fatalf("on=%v welcome = %v", on, w)
		}
	}
}

// The list carries only current subjects; the stored rows and the single endpoints stay.
func TestGetSummariesOnlyCurrent(t *testing.T) {
	h := summariesHarness(t, true)
	tok := h.tokenFor(testfixture.DefaultUserID)
	now := time.Now().UTC()
	old := now.Add(-10 * 24 * time.Hour)
	err := h.store.Apply(context.Background(), testfixture.WorkspaceID, func(ctx context.Context, tx store.Tx) error {
		for _, r := range []domain.AgentRun{
			{ID: "run-live", Status: domain.RunRunning},
			{ID: "run-old", Status: domain.RunSucceeded, FinishedAt: &old},
		} {
			r.WorkspaceID, r.CreatedAt, r.UpdatedAt = testfixture.WorkspaceID, old, old
			if err := tx.PutAgentRun(ctx, &r); err != nil {
				return err
			}
		}
		for i, b := range []string{"feat/live", "feat/old"} {
			status := domain.TaskInProgress
			if b == "feat/old" {
				status = domain.TaskCompleted
			}
			if err := tx.PutTask(ctx, &domain.Task{ID: "task-" + b, WorkspaceID: testfixture.WorkspaceID, Seq: i + 1, Title: "T",
				Status: status, Branch: &b, CreatedBy: testfixture.DefaultUserID, CreatedAt: old, UpdatedAt: old}); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	gen := now.Add(-time.Minute)
	for _, s := range []domain.Summary{
		{Scope: domain.SummaryScopeAgent, SubjectID: "run-live"}, {Scope: domain.SummaryScopeAgent, SubjectID: "run-old"},
		{Scope: domain.SummaryScopeBranch, SubjectID: "feat/live"}, {Scope: domain.SummaryScopeBranch, SubjectID: "feat/old"},
	} {
		s.Headline, s.Status, s.GeneratedAt = "H", domain.SummaryFresh, &gen
		putSummary(t, h, s)
	}
	res := h.expect(h.do("GET", sumURL(""), tok, nil), 200)
	ids := func(k string) []string {
		var out []string
		list, _ := res.body[k].([]any)
		for _, x := range list {
			out = append(out, x.(map[string]any)["subjectId"].(string))
		}
		return out
	}
	if a := ids("agents"); len(a) != 1 || a[0] != "run-live" {
		t.Fatalf("agents = %v", a)
	}
	if b := ids("branches"); len(b) != 1 || b[0] != "feat/live" {
		t.Fatalf("branches = %v", b)
	}
	h.expect(h.do("GET", sumURL("/agents/run-old"), tok, nil), 200)
	h.expect(h.do("GET", sumURL("/branches/feat/old"), tok, nil), 200)
}

// summariesHookHarness is summariesHarness with OnSummariesRead recording its calls.
func summariesHookHarness(t *testing.T, enabled bool) (*harness, *[]string) {
	t.Helper()
	var mu sync.Mutex
	calls := []string{}
	h := summariesHarnessOpts(t, enabled, func(id string) {
		mu.Lock()
		defer mu.Unlock()
		calls = append(calls, id)
	})
	return h, &calls
}

func TestSummariesReadHook(t *testing.T) {
	for _, tc := range []struct {
		name    string
		enabled bool
		team    bool
		want    int
	}{
		{"no team summary", true, false, 1},
		{"team summary exists", true, true, 0},
		{"summaries disabled", false, false, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			h, calls := summariesHookHarness(t, tc.enabled)
			if tc.team {
				putSummary(t, h, domain.Summary{Scope: domain.SummaryScopeTeam, SubjectID: testfixture.WorkspaceID,
					Status: domain.SummaryStale})
			}
			h.expect(h.do("GET", sumURL(""), h.tokenFor(testfixture.DefaultUserID), nil), 200)
			if len(*calls) != tc.want || (tc.want == 1 && (*calls)[0] != testfixture.WorkspaceID) {
				t.Fatalf("hook calls = %v, want %d", *calls, tc.want)
			}
		})
	}
}
