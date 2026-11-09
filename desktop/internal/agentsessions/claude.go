package agentsessions

import (
	"encoding/json"
	"path/filepath"
	"strings"
)

func textContent(raw json.RawMessage) string {
	if s := str(raw); s != "" {
		return s
	}
	var blocks []struct {
		Type string `json:"type"`
		Text string `json:"text"`
	}
	if json.Unmarshal(raw, &blocks) != nil {
		return ""
	}
	texts := []string{}
	for _, b := range blocks {
		if b.Type == "text" && b.Text != "" {
			texts = append(texts, b.Text)
		}
	}
	return strings.Join(texts, "\n")
}
func parseClaude(path string) parsed {
	p := parsed{Session: Session{ID: strings.TrimSuffix(filepath.Base(path), ".jsonl"), Agent: "claude"}}
	lines(path, func(row map[string]json.RawMessage) {
		stamp(&p.Session, row["timestamp"])
		if p.Dir == "" {
			p.Dir = str(row["cwd"])
		}
		message := object(row["message"])
		text := textContent(message["content"])
		switch str(row["type"]) {
		case "user":
			if string(row["isSidechain"]) == "true" || string(row["isMeta"]) == "true" || strings.HasPrefix(strings.TrimSpace(text), "<") || strings.TrimSpace(text) == "" {
				return
			}
			if p.FirstPrompt == "" {
				p.FirstPrompt = text
			}
			p.Messages++
		case "assistant":
			if model := str(message["model"]); model != "" {
				p.Model = model
			}
			if text != "" {
				p.LastReply = text
				p.Messages++
			}
		}
	})
	p.hidden = p.FirstPrompt == ""
	return p
}
