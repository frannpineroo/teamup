// Package summaries generates AI status summaries behind a provider-neutral interface.
package summaries

import (
	"context"
	"encoding/json"

	"github.com/frannpineroo/teamup/server/internal/domain"
)

// Request is one summarization call. Schema is OutputSchema(Scope).
type Request struct {
	Scope  domain.SummaryScope
	Input  json.RawMessage
	Schema json.RawMessage
}

// Result is the raw model output (JSON matching Schema) and its usage.
type Result struct {
	Output    json.RawMessage
	Model     string
	TokensIn  int
	TokensOut int
}

// Summarizer turns structured input into a structured summary.
type Summarizer interface {
	Summarize(ctx context.Context, req Request) (Result, error)
}

// Output is the shape the model must return.
type Output struct {
	Headline       string                 `json:"headline"`
	Bullets        []domain.SummaryBullet `json:"bullets"`
	NeedsAttention []AttentionOut         `json:"needsAttention,omitempty"`
}

// AttentionOut is one attention item as returned by the model.
type AttentionOut struct {
	Kind     domain.AttentionKind `json:"kind"`
	Reason   string               `json:"reason"`
	Severity domain.Severity      `json:"severity"`
	Source   domain.SummarySource `json:"source"`
}
