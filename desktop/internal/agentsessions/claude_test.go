package agentsessions

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestClaudeSession(t *testing.T) {
	home := t.TempDir()
	fixture, err := os.ReadFile("testdata/claude.jsonl")
	if err != nil {
		t.Fatal(err)
	}
	put(t, claudeFile(home, "abc"), strings.ReplaceAll(string(fixture), "/synthetic/repo", home))
	s := list(t, NewIndex(home))
	if len(s) != 1 {
		t.Fatal(s)
	}
	got := s[0]
	if got.FirstPrompt != "First question" || got.LastReply != "Third reply" || got.Messages != 5 || got.Model != "model-b" || got.Dir != home {
		t.Fatalf("%+v", got)
	}
}
func TestClaudeCountsSubagents(t *testing.T) {
	home := t.TempDir()
	path := claudeFile(home, "abc")
	put(t, path, userLine(home, "hello"))
	for _, id := range []string{"one", "two"} {
		put(t, filepath.Join(strings.TrimSuffix(path, ".jsonl"), "subagents", "agent-"+id+".jsonl"), "{}")
	}
	if list(t, NewIndex(home))[0].Subagents != 2 {
		t.Fatal("missing children")
	}
}
func TestClaudeWithoutPromptsIsSkipped(t *testing.T) {
	home := t.TempDir()
	put(t, claudeFile(home, "abc"), userLine(home, "<command-name>help</command-name>"))
	if len(list(t, NewIndex(home))) != 0 {
		t.Fatal("command listed")
	}
}
