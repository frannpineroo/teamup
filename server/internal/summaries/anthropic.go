package summaries

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/anthropics/anthropic-sdk-go/v2"
	"github.com/anthropics/anthropic-sdk-go/v2/option"
)

const (
	requestTimeout = 60 * time.Second
	maxTokens      = 4000
	systemPrompt   = "You write short status summaries for a software team from the JSON the user sends. " +
		"Use only facts present in the input. Every bullet and attention item must cite a source " +
		"{type, id} that appears in the input. Reply only with JSON matching the schema."
)

type anthropicProvider struct {
	client anthropic.Client
	model  string
}

// NewAnthropic returns a Summarizer backed by the Claude Messages API with structured
// outputs. The API key is never logged or included in errors.
func NewAnthropic(apiKey, model string) Summarizer {
	return &anthropicProvider{
		client: anthropic.NewClient(option.WithAPIKey(apiKey), option.WithRequestTimeout(requestTimeout)),
		model:  model,
	}
}

func (p *anthropicProvider) Summarize(ctx context.Context, req Request) (Result, error) {
	var schema map[string]any
	if err := json.Unmarshal(req.Schema, &schema); err != nil {
		return Result{}, fmt.Errorf("summaries: schema: %w", err)
	}
	ctx, cancel := context.WithTimeout(ctx, requestTimeout)
	defer cancel()

	// Thinking is always on for this model (omitted on purpose); no sampling parameters.
	resp, err := p.client.Messages.New(ctx, anthropic.MessageNewParams{
		Model:     p.model,
		MaxTokens: maxTokens,
		System:    []anthropic.TextBlockParam{{Text: systemPrompt}},
		Messages: []anthropic.MessageParam{
			anthropic.NewUserMessage(anthropic.NewTextBlock(string(req.Input))),
		},
		OutputConfig: anthropic.OutputConfigParam{
			Effort: anthropic.OutputConfigEffortLow,
			Format: anthropic.JSONOutputFormatParam{Schema: schema},
		},
	})
	if err != nil {
		return Result{}, fmt.Errorf("summaries: anthropic: %w", err)
	}
	switch resp.StopReason {
	case anthropic.StopReasonRefusal:
		return Result{}, errors.New("summaries: model refused the request")
	case anthropic.StopReasonMaxTokens:
		return Result{}, errors.New("summaries: output truncated at max_tokens")
	}
	var text strings.Builder
	for _, block := range resp.Content {
		if t, ok := block.AsAny().(anthropic.TextBlock); ok {
			text.WriteString(t.Text)
		}
	}
	if text.Len() == 0 {
		return Result{}, errors.New("summaries: empty model output")
	}
	return Result{
		Output:    json.RawMessage(text.String()),
		Model:     string(resp.Model),
		TokensIn:  int(resp.Usage.InputTokens),
		TokensOut: int(resp.Usage.OutputTokens),
	}, nil
}
