package summaries

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"sort"
	"sync"

	"github.com/frannpineroo/teamup/server/internal/domain"
)

// Fake is a deterministic Summarizer for tests and the in-memory server. It is safe for
// concurrent use.
type Fake struct {
	mu     sync.Mutex
	calls  int
	inject []domain.SummarySource
	fail   []error
}

func NewFake() *Fake { return &Fake{} }

// Calls is how many times Summarize has been called.
func (f *Fake) Calls() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.calls
}

// InjectSource makes the following outputs include an extra bullet citing src.
func (f *Fake) InjectSource(src domain.SummarySource) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.inject = append(f.inject, src)
}

// FailNext makes the next call return err.
func (f *Fake) FailNext(err error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.fail = append(f.fail, err)
}

func (f *Fake) Summarize(_ context.Context, req Request) (Result, error) {
	f.mu.Lock()
	f.calls++
	if len(f.fail) > 0 {
		err := f.fail[0]
		f.fail = f.fail[1:]
		f.mu.Unlock()
		return Result{}, err
	}
	inject := append([]domain.SummarySource(nil), f.inject...)
	f.mu.Unlock()

	sum := sha256.Sum256(req.Input)
	h := hex.EncodeToString(sum[:])[:8]
	out := Output{Headline: "Summary " + h, Bullets: []domain.SummaryBullet{}}
	if src, ok := inputSource(req.Input); ok {
		out.Bullets = append(out.Bullets, domain.SummaryBullet{Text: "Input " + h, Source: src})
	}
	for _, s := range inject {
		out.Bullets = append(out.Bullets, domain.SummaryBullet{Text: "Injected " + s.ID, Source: s})
	}
	if req.Scope == domain.SummaryScopeTeam {
		out.NeedsAttention = []AttentionOut{}
	}
	b, err := json.Marshal(out)
	if err != nil {
		return Result{}, err
	}
	return Result{Output: b, Model: "fake", TokensIn: len(req.Input), TokensOut: len(b)}, nil
}

// inputSource picks a source that exists in the input, so fake bullets survive
// validation: the first {type, id} object found (keys in sorted order), else the run id or
// the branch name of the facts.
func inputSource(input json.RawMessage) (domain.SummarySource, bool) {
	var v any
	if err := json.Unmarshal(input, &v); err != nil {
		return domain.SummarySource{}, false
	}
	if src, ok := findSource(v); ok {
		return src, true
	}
	root, _ := v.(map[string]any)
	facts, _ := root["facts"].(map[string]any)
	if run, ok := facts["run"].(map[string]any); ok {
		if id, _ := run["id"].(string); id != "" {
			return domain.SummarySource{Type: domain.SourceAgentRun, ID: id}, true
		}
	}
	if b, _ := facts["branch"].(string); b != "" {
		return domain.SummarySource{Type: domain.SourceBranch, ID: b}, true
	}
	return domain.SummarySource{}, false
}

func findSource(v any) (domain.SummarySource, bool) {
	switch t := v.(type) {
	case map[string]any:
		typ, _ := t["type"].(string)
		id, _ := t["id"].(string)
		if id != "" && domain.SourceType(typ).Valid() {
			return domain.SummarySource{Type: domain.SourceType(typ), ID: id}, true
		}
		keys := make([]string, 0, len(t))
		for k := range t {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		for _, k := range keys {
			if src, ok := findSource(t[k]); ok {
				return src, true
			}
		}
	case []any:
		for _, e := range t {
			if src, ok := findSource(e); ok {
				return src, true
			}
		}
	}
	return domain.SummarySource{}, false
}
