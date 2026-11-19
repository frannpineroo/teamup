package summaries

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"sync"
	"testing"

	"github.com/frannpineroo/teamup/server/internal/domain"
)

func summarize(t *testing.T, f *Fake, scope domain.SummaryScope, input string) (Result, error) {
	t.Helper()
	return f.Summarize(context.Background(), Request{Scope: scope, Input: json.RawMessage(input), Schema: OutputSchema(scope)})
}

func TestFakeDeterministic(t *testing.T) {
	f := NewFake()
	a, err := summarize(t, f, domain.SummaryScopeBranch, `{"x":1}`)
	if err != nil {
		t.Fatal(err)
	}
	b, _ := summarize(t, f, domain.SummaryScopeBranch, `{"x":1}`)
	c, _ := summarize(t, f, domain.SummaryScopeBranch, `{"x":2}`)
	if string(a.Output) != string(b.Output) || string(a.Output) == string(c.Output) {
		t.Fatalf("not deterministic: %s | %s | %s", a.Output, b.Output, c.Output)
	}
	if f.Calls() != 3 {
		t.Fatalf("calls = %d", f.Calls())
	}
	var out Output
	if err := json.Unmarshal(a.Output, &out); err != nil || out.Headline == "" {
		t.Fatalf("output = %s err=%v", a.Output, err)
	}
}

func TestFakeInjectSource(t *testing.T) {
	f := NewFake()
	src := domain.SummarySource{Type: domain.SourcePr, ID: "injected-1"}
	f.InjectSource(src)
	res, _ := summarize(t, f, domain.SummaryScopeAgent, `{}`)
	var out Output
	if err := json.Unmarshal(res.Output, &out); err != nil {
		t.Fatal(err)
	}
	found := false
	for _, b := range out.Bullets {
		if b.Source == src {
			found = true
		}
	}
	if !found {
		t.Fatalf("injected source missing: %s", res.Output)
	}
}

func TestFakeFailNext(t *testing.T) {
	f := NewFake()
	boom := errors.New("boom")
	f.FailNext(boom)
	if _, err := summarize(t, f, domain.SummaryScopeAgent, `{}`); !errors.Is(err, boom) {
		t.Fatalf("err = %v", err)
	}
	if _, err := summarize(t, f, domain.SummaryScopeAgent, `{}`); err != nil {
		t.Fatalf("second call: %v", err)
	}
}

func TestFakeConcurrent(t *testing.T) {
	f := NewFake()
	var wg sync.WaitGroup
	for i := 0; i < 20; i++ {
		wg.Add(1)
		go func() { defer wg.Done(); _, _ = summarize(t, f, domain.SummaryScopeTeam, `{}`) }()
	}
	wg.Wait()
	if f.Calls() != 20 {
		t.Fatalf("calls = %d", f.Calls())
	}
}

func schemaProps(t *testing.T, scope domain.SummaryScope) map[string]any {
	t.Helper()
	var s map[string]any
	if err := json.Unmarshal(OutputSchema(scope), &s); err != nil {
		t.Fatal(err)
	}
	if s["additionalProperties"] != false {
		t.Fatalf("additionalProperties must be false: %v", s)
	}
	return s["properties"].(map[string]any)
}

func TestOutputSchemaTeamHasNeedsAttention(t *testing.T) {
	props := schemaProps(t, domain.SummaryScopeTeam)
	if _, ok := props["needsAttention"]; !ok {
		t.Fatal("team schema lacks needsAttention")
	}
	raw := string(OutputSchema(domain.SummaryScopeTeam))
	for _, e := range []string{"agent_waiting", "task_stalled", "high", "agent_run", "message"} {
		if !strings.Contains(raw, `"`+e+`"`) {
			t.Fatalf("enum %s missing", e)
		}
	}
}

func TestOutputSchemaBranchHasNot(t *testing.T) {
	for _, sc := range []domain.SummaryScope{domain.SummaryScopeBranch, domain.SummaryScopeAgent} {
		props := schemaProps(t, sc)
		if _, ok := props["needsAttention"]; ok {
			t.Fatalf("%s schema has needsAttention", sc)
		}
		if _, ok := props["headline"]; !ok {
			t.Fatal("no headline")
		}
	}
}

func TestFakeBulletSourceFromInput(t *testing.T) {
	f := NewFake()
	agent := `{"scope":"agent","facts":{"run":{"id":"run7","status":"running"},"signals":[]},"ops":[]}`
	res, _ := summarize(t, f, domain.SummaryScopeAgent, agent)
	var out Output
	if err := json.Unmarshal(res.Output, &out); err != nil {
		t.Fatal(err)
	}
	if len(out.Bullets) != 1 || out.Bullets[0].Source != (domain.SummarySource{Type: domain.SourceAgentRun, ID: "run7"}) {
		t.Fatalf("agent bullets = %+v", out.Bullets)
	}
	again, _ := summarize(t, f, domain.SummaryScopeAgent, agent)
	if string(again.Output) != string(res.Output) {
		t.Fatal("not deterministic")
	}

	branch := `{"scope":"branch","facts":{"branch":"feat/a","tasks":[],"pullRequests":[],"runs":[],"signals":[]},"ops":[]}`
	res, _ = summarize(t, f, domain.SummaryScopeBranch, branch)
	out = Output{}
	_ = json.Unmarshal(res.Output, &out)
	if len(out.Bullets) != 1 || out.Bullets[0].Source != (domain.SummarySource{Type: domain.SourceBranch, ID: "feat/a"}) {
		t.Fatalf("branch bullets = %+v", out.Bullets)
	}

	team := `{"scope":"team","summaries":[{"scope":"agent","subjectId":"run1","headline":"h","bullets":[{"text":"x","source":{"type":"task","id":"t9"}}]}],"signals":[]}`
	res, _ = summarize(t, f, domain.SummaryScopeTeam, team)
	out = Output{}
	_ = json.Unmarshal(res.Output, &out)
	if len(out.Bullets) != 1 || out.Bullets[0].Source != (domain.SummarySource{Type: domain.SourceTask, ID: "t9"}) {
		t.Fatalf("team bullets = %+v", out.Bullets)
	}

	res, _ = summarize(t, f, domain.SummaryScopeBranch, `{"x":1}`)
	out = Output{}
	_ = json.Unmarshal(res.Output, &out)
	if len(out.Bullets) != 0 || out.Headline == "" {
		t.Fatalf("no source: %+v", out)
	}
}
