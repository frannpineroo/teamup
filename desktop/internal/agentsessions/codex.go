package agentsessions

import "encoding/json"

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
func parseCodex(path string) parsed {
	p := parsed{Session: Session{Agent: "codex"}}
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
		}
	})
	return p
}
