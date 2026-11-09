package agentsessions

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// QARelease tests never use the developer's actual agent history.
func TestQAReleaseSessionIndexIsReadOnly(t *testing.T) {
	home := t.TempDir()
	path := claudeFile(home, "qa-session")
	body := userLine(home, "Synthetic release prompt")
	put(t, path, body)
	before, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	x := NewIndex(home)
	for i := 0; i < 3; i++ {
		got := list(t, x)
		if len(got) != 1 || got[0].FirstPrompt != "Synthetic release prompt" {
			t.Fatalf("index: %+v", got)
		}
	}
	after, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if string(data) != body || !before.ModTime().Equal(after.ModTime()) || before.Mode() != after.Mode() {
		t.Fatal("index changed session data, mtime or permissions")
	}
}

func TestQAReleaseDeletedSessionsLeaveNoCachedResumePath(t *testing.T) {
	home := t.TempDir()
	path := claudeFile(home, "qa-session")
	put(t, path, userLine(home, "Synthetic prompt"))
	x := NewIndex(home)
	list(t, x)
	if _, ok := x.Path("claude", "qa-session"); !ok {
		t.Fatal("session not indexed")
	}
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if len(list(t, x)) != 0 {
		t.Fatal("deleted session still listed")
	}
	if _, ok := x.Path("claude", "qa-session"); ok {
		t.Fatal("deleted session is still resumable from cache")
	}
}

func TestQAReleaseCodexResponseItemsHaveMessages(t *testing.T) {
	home := t.TempDir()
	path := filepath.Join(home, ".codex", "sessions", "rollout-imported.jsonl")
	// Imported histories can carry messages as response_item rather than event_msg.
	body := `{"type":"session_meta","payload":{"id":"imported-1","cwd":"SYNTHETIC_DIR","source":"cli"}}
{"timestamp":"2026-11-09T10:00:00Z","type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"Synthetic imported prompt"}]}}
{"timestamp":"2026-11-09T10:01:00Z","type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"Synthetic imported reply"}]}}
`
	put(t, path, strings.ReplaceAll(body, "SYNTHETIC_DIR", filepath.ToSlash(home)))
	got := list(t, NewIndex(home))
	if len(got) != 1 || got[0].Messages != 2 || got[0].FirstPrompt != "Synthetic imported prompt" || got[0].LastReply != "Synthetic imported reply" {
		t.Fatalf("imported history lost messages: %+v", got)
	}
}

func TestQAReleaseCodexMixedFormatsDoNotDoubleCount(t *testing.T) {
	home := t.TempDir()
	path := filepath.Join(home, ".codex", "sessions", "rollout-mixed.jsonl")
	body := codexBody("mixed-1", home, "cli", "") + `{"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"Question"}]}}
{"type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"Reply"}]}}
`
	put(t, path, body)
	got := list(t, NewIndex(home))
	if len(got) != 1 || got[0].Messages != 2 {
		t.Fatalf("duplicated imported messages: %+v", got)
	}
}
