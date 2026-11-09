package agentsessions

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func put(t *testing.T, path, body string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(body), 0600); err != nil {
		t.Fatal(err)
	}
}
func claudeFile(home, id string) string {
	return filepath.Join(home, ".claude", "projects", "project", id+".jsonl")
}
func userLine(dir, prompt string) string {
	b, _ := json.Marshal(map[string]any{"timestamp": "2026-11-08T12:00:00Z", "type": "user", "cwd": dir, "message": map[string]any{"content": prompt}})
	return string(b) + "\n"
}
func list(t *testing.T, x *Index) []Session {
	t.Helper()
	s, err := x.List()
	if err != nil {
		t.Fatal(err)
	}
	return s
}
func TestMissingFolders(t *testing.T) {
	if s := list(t, NewIndex(t.TempDir())); len(s) != 0 {
		t.Fatal(s)
	}
}
func TestBadLinesAreSkipped(t *testing.T) {
	home := t.TempDir()
	path := claudeFile(home, "abc")
	put(t, path, "invalid\n"+userLine(home, "hello")+`{"type":"tool_result","data":"`+strings.Repeat("x", 5<<20)+`"}`+"\n"+`{"type":`)
	if s := list(t, NewIndex(home)); len(s) != 1 || s[0].FirstPrompt != "hello" {
		t.Fatal(s)
	}
}
func TestUnchangedFilesAreNotReread(t *testing.T) {
	home := t.TempDir()
	path := claudeFile(home, "abc")
	put(t, path, userLine(home, "hello"))
	x := NewIndex(home)
	reads := 0
	x.onRead = func(string) { reads++ }
	list(t, x)
	list(t, x)
	if reads != 1 {
		t.Fatal(reads)
	}
	put(t, path, userLine(home, "hello")+userLine(home, "again"))
	list(t, x)
	if reads != 2 {
		t.Fatal(reads)
	}
}
func TestDirExistsIsFresh(t *testing.T) {
	home := t.TempDir()
	dir := filepath.Join(home, "repo")
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	put(t, claudeFile(home, "abc"), userLine(dir, "hello"))
	x := NewIndex(home)
	if !list(t, x)[0].DirExists {
		t.Fatal("missing existing directory")
	}
	if err := os.Remove(dir); err != nil {
		t.Fatal(err)
	}
	if list(t, x)[0].DirExists {
		t.Fatal("stale existence")
	}
}
func TestTextsAreCut(t *testing.T) {
	home := t.TempDir()
	put(t, claudeFile(home, "abc"), userLine(home, strings.Repeat("界", 2100)))
	if len([]rune(list(t, NewIndex(home))[0].FirstPrompt)) != 2000 {
		t.Fatal("not cut by runes")
	}
}
func TestSortedByLastActivity(t *testing.T) {
	home := t.TempDir()
	put(t, claudeFile(home, "a"), userLine(home, "a"))
	put(t, claudeFile(home, "b"), strings.ReplaceAll(userLine(home, "b"), "12:00:00", "13:00:00"))
	s := list(t, NewIndex(home))
	if s[0].ID != "b" || !s[0].UpdatedAt.After(s[1].UpdatedAt) {
		t.Fatal(s)
	}
}
func TestNewSubagentCountsWithoutRereadingParent(t *testing.T) {
	home := t.TempDir()
	path := claudeFile(home, "abc")
	put(t, path, userLine(home, "hello"))
	x := NewIndex(home)
	list(t, x)
	reads := 0
	x.onRead = func(string) { reads++ }
	put(t, filepath.Join(strings.TrimSuffix(path, ".jsonl"), "subagents", "agent-1.jsonl"), "{}\n")
	if s := list(t, x); s[0].Subagents != 1 || reads != 0 {
		t.Fatalf("%+v, reads=%d", s, reads)
	}
	parent := filepath.Join(home, ".codex", "sessions", "rollout-parent.jsonl")
	put(t, parent, codexBody("parent", home, "cli", ""))
	list(t, x)
	put(t, filepath.Join(home, ".codex", "sessions", "rollout-child.jsonl"), codexBody("child", home, "cli", "parent"))
	s := list(t, x)
	for _, row := range s {
		if row.ID == "parent" && row.Subagents != 1 {
			t.Fatal(row)
		}
	}
}
func TestModifiedAt(t *testing.T) {
	home := t.TempDir()
	path := claudeFile(home, "abc")
	put(t, path, userLine(home, "hello"))
	at := time.Now().Add(-time.Hour)
	if err := os.Chtimes(path, at, at); err != nil {
		t.Fatal(err)
	}
	if !list(t, NewIndex(home))[0].ModifiedAt.Equal(at) {
		t.Fatal("mtime lost")
	}
}
