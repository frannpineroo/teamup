package agentsessions

import (
	"encoding/json"
	"path/filepath"
	"testing"
)

func codexBody(id, dir, source, parent string) string {
	meta, _ := json.Marshal(map[string]any{"timestamp": "2026-11-08T12:00:00Z", "type": "session_meta", "payload": map[string]any{"id": id, "cwd": dir, "source": source, "parent_thread_id": parent}})
	return string(meta) + "\n" + `{"type":"event_msg","payload":{"type":"user_message","message":"Question"}}` + "\n" + `{"type":"event_msg","payload":{"type":"agent_message","message":"Reply"}}` + "\n" + `{"timestamp":"2026-11-08T12:01:00Z","type":"turn_context","payload":{"model":"model-c"}}` + "\n"
}
func TestCodexSession(t *testing.T) {
	home := t.TempDir()
	put(t, filepath.Join(home, ".codex", "sessions", "2026", "rollout-abc.jsonl"), codexBody("abc", home, "cli", ""))
	s := list(t, NewIndex(home))
	if len(s) != 1 || s[0].FirstPrompt != "Question" || s[0].LastReply != "Reply" || s[0].Messages != 2 || s[0].Model != "model-c" {
		t.Fatal(s)
	}
}
func TestCodexSubagentCountsOnParent(t *testing.T) {
	home := t.TempDir()
	for _, id := range []string{"parent", "child"} {
		parent := ""
		if id == "child" {
			parent = "parent"
		}
		put(t, filepath.Join(home, ".codex", "sessions", "rollout-"+id+".jsonl"), codexBody(id, home, "cli", parent))
	}
	s := list(t, NewIndex(home))
	if len(s) != 1 || s[0].ID != "parent" || s[0].Subagents != 1 {
		t.Fatal(s)
	}
}
func TestCodexExecIsSkipped(t *testing.T) {
	home := t.TempDir()
	put(t, filepath.Join(home, ".codex", "sessions", "rollout-abc.jsonl"), codexBody("abc", home, "exec", ""))
	if len(list(t, NewIndex(home))) != 0 {
		t.Fatal("exec listed")
	}
}
