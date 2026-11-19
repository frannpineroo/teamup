package summaries

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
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
	out := Output{
		Headline: "Summary " + h,
		Bullets: []domain.SummaryBullet{{
			Text:   "Input " + h,
			Source: domain.SummarySource{Type: domain.SourceBranch, ID: h},
		}},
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
