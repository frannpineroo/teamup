package bridge_test

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"testing"
)

func TestEditorOpenPassesWorktreeAndFile(t *testing.T) {
	b, mine, _ := linkedClone(t)
	w := createWorktree(t, b, "editor", "editor", "", "")
	if err := b.WorktreeSelect("ws", w.Path); err != nil {
		t.Fatal(err)
	}
	b.AppInstalled = func(app string) bool { return app == "Visual Studio Code" }
	var app string
	var paths []string
	b.OpenWith = func(a string, p ...string) error { app, paths = a, p; return nil }
	for _, path := range []string{"README.md", "file with spaces.txt"} {
		if err := b.EditorOpen("vscode", path); err != nil {
			t.Fatal(err)
		}
		if app != "Visual Studio Code" || !slices.Equal(paths, []string{w.Path, filepath.Join(w.Path, path)}) {
			t.Fatalf("open = %q %v (clone = %q)", app, paths, mine)
		}
	}
}

func TestEditorOpenRejectsEscapes(t *testing.T) {
	b, _, _ := linkedClone(t)
	b.AppInstalled = func(string) bool { return true }
	b.OpenWith = func(string, ...string) error { t.Fatal("invalid request opened an editor"); return nil }
	for _, path := range []string{"../x", "/etc/passwd"} {
		assertCode(t, b.EditorOpen("vscode", path), "bad_request")
	}
	assertCode(t, b.EditorOpen("unknown", "README.md"), "bad_request")
}

func TestEditorOpenNotInstalled(t *testing.T) {
	b, _, _ := linkedClone(t)
	b.AppInstalled = func(string) bool { return false }
	b.OpenWith = func(string, ...string) error { t.Fatal("missing editor was opened"); return nil }
	assertCode(t, b.EditorOpen("cursor", "README.md"), "editor_missing")
}

func TestEditorListOrder(t *testing.T) {
	b := gitBridge(t)
	b.AppInstalled = func(app string) bool { return app == "Cursor" }
	got := b.EditorList()
	if len(got) != 2 || got[0].ID != "vscode" || got[0].Name != "Visual Studio Code" || got[0].Installed || got[1].ID != "cursor" || got[1].Name != "Cursor" || !got[1].Installed {
		t.Fatalf("editors = %+v", got)
	}
	body, err := json.Marshal(got[0])
	if err != nil || string(body) != `{"id":"vscode","name":"Visual Studio Code","installed":false}` {
		t.Fatalf("json = %s, %v", body, err)
	}
}

func TestEditorOpenReturnsLaunchError(t *testing.T) {
	b, _, _ := linkedClone(t)
	b.AppInstalled = func(string) bool { return true }
	b.OpenWith = func(string, ...string) error { return errors.New("launch failed") }
	if err := b.EditorOpen("vscode", "README.md"); err == nil {
		t.Fatal("launch error was lost")
	}
}

func TestGitListFilesUsesSelectedWorktree(t *testing.T) {
	b, mine, _ := linkedClone(t)
	w := createWorktree(t, b, "files", "files", "", "")
	for root, name := range map[string]string{mine: "main-only.txt", w.Path: "linked-only.txt"} {
		if err := os.WriteFile(filepath.Join(root, name), []byte("x"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if err := b.WorktreeSelect("ws", w.Path); err != nil {
		t.Fatal(err)
	}
	got, err := b.GitListFiles()
	if err != nil || !slices.Contains(got.Files, "linked-only.txt") || slices.Contains(got.Files, "main-only.txt") || got.Truncated {
		t.Fatalf("list = %+v, %v", got, err)
	}
	body, err := json.Marshal(got)
	if err != nil {
		t.Fatal(err)
	}
	var wire map[string]json.RawMessage
	if err := json.Unmarshal(body, &wire); err != nil || wire["files"] == nil || string(wire["truncated"]) != "false" {
		t.Fatalf("json = %s, %v", body, err)
	}
}
