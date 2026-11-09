package agentsessions

import (
	"encoding/json"
	"strings"
)

func parentIn(raw json.RawMessage) string {
	m := object(raw)
	if id := str(m["parent_thread_id"]); id != "" {
		return id
	}
	for _, child := range m {
		if id := parentIn(child); id != "" {
			return id
		}
	}
	return ""
}

// itemText joins the text parts of a response_item message's content.
func itemText(raw json.RawMessage) string {
	var parts []struct {
		Type string `json:"type"`
		Text string `json:"text"`
	}
	_ = json.Unmarshal(raw, &parts)
	text := ""
	for _, part := range parts {
		if (part.Type == "input_text" || part.Type == "output_text") && part.Text != "" {
			if text != "" {
				text += "\n"
			}
			text += part.Text
		}
	}
	return text
}

func parseCodex(path string) parsed {
	p := parsed{Session: Session{Agent: "codex"}}
	// Imported histories carry messages only as response_item; live ones write both forms,
	// so response_item counts only when the file has no event_msg messages.
	var items Session
	lines(path, func(row map[string]json.RawMessage) {
		stamp(&p.Session, row["timestamp"])
		payload := object(row["payload"])
		switch str(row["type"]) {
		case "session_meta":
			p.ID, p.Dir = str(payload["id"]), str(payload["cwd"])
			p.parent = str(payload["parent_thread_id"])
			if p.parent == "" {
				p.parent = parentIn(payload["source"])
			}
			p.hidden = p.parent != "" || str(payload["source"]) == "exec" || object(payload["source"]) != nil
		case "turn_context":
			if model := str(payload["model"]); model != "" {
				p.Model = model
			}
		case "event_msg":
			text := str(payload["message"])
			if text == "" {
				return
			}
			switch str(payload["type"]) {
			case "user_message":
				if p.FirstPrompt == "" {
					p.FirstPrompt = text
				}
				p.Messages++
			case "agent_message":
				p.LastReply = text
				p.Messages++
			}
		case "response_item":
			if str(payload["type"]) != "message" {
				return
			}
			text := itemText(payload["content"])
			if text == "" || strings.HasPrefix(text, "<") {
				return
			}
			switch str(payload["role"]) {
			case "user":
				if items.FirstPrompt == "" {
					items.FirstPrompt = text
				}
				items.Messages++
			case "assistant":
				items.LastReply = text
				items.Messages++
			}
		}
	})
	if p.Messages == 0 {
		p.FirstPrompt, p.LastReply, p.Messages = items.FirstPrompt, items.LastReply, items.Messages
	}
	return p
}
