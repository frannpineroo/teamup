package bridge_test

import (
	"github.com/frannpineroo/teamup/desktop/internal/agentsessions"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestWorkspaceForDirFindsClonesAndWorktrees(t *testing.T) {
	b, root, _ := linkedClone(t)
	w := createWorktree(t, b, "inside", "inside", "", "")
	loose := filepath.Join(t.TempDir(), "loose")
	sh(t, root, "worktree", "add", "-b", "loose", loose)
	for _, dir := range []string{root, w.Path, loose, filepath.Join(root+".worktrees", "gone")} {
		got, err := b.WorkspaceForDir(dir)
		if err != nil || got != "ws" {
			t.Fatalf("%s -> %s, %v", dir, got, err)
		}
	}
	if got, err := b.WorkspaceForDir(t.TempDir()); err != nil || got != "" {
		t.Fatalf("foreign=%s,%v", got, err)
	}
}
func TestAgentSessionModifiedReadsTheFile(t *testing.T) {
	b := gitBridge(t)
	home := t.TempDir()
	path := filepath.Join(home, ".claude", "projects", "test", "abc.jsonl")
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(`{"type":"user","cwd":"/synthetic","message":{"content":"Hello"}}`+"\n"), 0600); err != nil {
		t.Fatal(err)
	}
	b.Sessions = agentsessions.NewIndex(home)
	if _, err := b.AgentSessions(); err != nil {
		t.Fatal(err)
	}
	at := time.Now().Add(time.Hour).Truncate(time.Second)
	if err := os.Chtimes(path, at, at); err != nil {
		t.Fatal(err)
	}
	got, err := b.AgentSessionModified("claude", "abc")
	if err != nil || !got.Equal(at) {
		t.Fatalf("modified=%v,%v", got, err)
	}
}
