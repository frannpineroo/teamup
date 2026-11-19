package summaries

import (
	"encoding/json"

	"github.com/frannpineroo/teamup/server/internal/domain"
)

type obj = map[string]any

func sourceSchema() obj {
	return obj{
		"type":                 "object",
		"additionalProperties": false,
		"required":             []string{"type", "id"},
		"properties": obj{
			"type": obj{"type": "string", "enum": []string{
				string(domain.SourceAgentRun), string(domain.SourceBranch), string(domain.SourcePr),
				string(domain.SourceMessage), string(domain.SourceTask)}},
			"id": obj{"type": "string"},
		},
	}
}

// OutputSchema is the JSON schema of Output for a scope. Only the team scope carries
// needsAttention. Objects set additionalProperties:false and list every property in
// required, as structured outputs demands.
func OutputSchema(scope domain.SummaryScope) json.RawMessage {
	bullet := obj{
		"type":                 "object",
		"additionalProperties": false,
		"required":             []string{"text", "source"},
		"properties":           obj{"text": obj{"type": "string"}, "source": sourceSchema()},
	}
	props := obj{
		"headline": obj{"type": "string"},
		"bullets":  obj{"type": "array", "items": bullet},
	}
	required := []string{"headline", "bullets"}
	if scope == domain.SummaryScopeTeam {
		props["needsAttention"] = obj{"type": "array", "items": obj{
			"type":                 "object",
			"additionalProperties": false,
			"required":             []string{"kind", "reason", "severity", "source"},
			"properties": obj{
				"kind": obj{"type": "string", "enum": []string{
					string(domain.AttentionAgentWaiting), string(domain.AttentionAgentBlocked),
					string(domain.AttentionPrUnreviewed), string(domain.AttentionTaskStalled)}},
				"reason": obj{"type": "string"},
				"severity": obj{"type": "string", "enum": []string{
					string(domain.SeverityLow), string(domain.SeverityMedium), string(domain.SeverityHigh)}},
				"source": sourceSchema(),
			},
		}}
		required = append(required, "needsAttention")
	}
	b, err := json.Marshal(obj{
		"type":                 "object",
		"additionalProperties": false,
		"required":             required,
		"properties":           props,
	})
	if err != nil {
		panic(err) // static structure, cannot fail
	}
	return b
}
