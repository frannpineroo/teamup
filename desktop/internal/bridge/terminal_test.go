//go:build !windows

package bridge_test

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/frannpineroo/teamup/desktop/internal/agentcli"
	"github.com/frannpineroo/teamup/desktop/internal/bridge"
	"github.com/frannpineroo/teamup/desktop/internal/termsvc"
)

// capture keeps terminal output per session, on top of the plain recorder.
type capture struct {
	recorder
	data map[string][]byte
}

func (c *capture) Emit(name string, data any) {
	c.recorder.Emit(name, data)
	if d, ok := data.(termsvc.Data); ok {
		c.mu.Lock()
		c.data[d.ID] = append(c.data[d.ID], d.Data...)
		c.mu.Unlock()
	}
}

func (c *capture) text(id string) string {
	c.mu.Lock()
	defer c.mu.Unlock()
	return string(c.data[id])
}

func terminalBridge(t *testing.T) (*bridge.Bridge, *capture) {
	t.Helper()
	b := gitBridge(t)
	em := &capture{data: map[string][]byte{}}
	// An interactive sh with a bare PATH: no login profile, so a real "claude" on the
	// developer's machine can never start from these tests.
	tsh := filepath.Join(t.TempDir(), "testsh")
	if err := os.WriteFile(tsh, []byte("#!/bin/sh\nPATH=/usr/bin:/bin; export PATH\nexec /bin/sh -i\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	b.Terminals = termsvc.New(em, termsvc.Options{Shell: tsh})
	t.Cleanup(b.Terminals.CloseAll)
	sh := filepath.Join(t.TempDir(), "fakesh")
	body := "#!/bin/sh\nprintf '__teamup__\\tclaude\\t/usr/local/bin/claude\\n'\n"
	if err := os.WriteFile(sh, []byte(body), 0o755); err != nil {
		t.Fatal(err)
	}
	b.CLIs = &agentcli.Detector{Shell: sh, Timeout: 5 * time.Second}
	return b, em
}

func waitFor(t *testing.T, what string, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if cond() {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for %s", what)
}

func TestAgentCLIsReportsDetection(t *testing.T) {
	b, _ := terminalBridge(t)
	r := b.AgentCLIs(false)
	if r.Failed || len(r.CLIs) != 5 || !r.CLIs[0].Installed || r.CLIs[1].Installed {
		t.Fatalf("result = %+v", r)
	}
	if !b.TerminalSupported() {
		t.Fatal("unsupported on unix")
	}
}

func TestTerminalOpenShellStartsInHomeWithoutAFolder(t *testing.T) {
	b, em := terminalBridge(t)
	home := t.TempDir()
	t.Setenv("HOME", home)
	info, err := b.TerminalOpen("ws", "", "", 0, "", 80, 24, "")
	if err != nil || info.Title != "Shell" || info.CLI != "" {
		t.Fatalf("open = %+v, %v", info, err)
	}
	b.TerminalWrite(info.ID, "pwd\r")
	waitFor(t, "pwd", func() bool { return strings.Contains(em.text(info.ID), home) })
}

func TestTerminalOpenUsesTheLinkedFolder(t *testing.T) {
	b, em := terminalBridge(t)
	root := initRepo(t, t.TempDir())
	if _, err := b.OpenWorkspace(root); err != nil {
		t.Fatal(err)
	}
	info, err := b.TerminalOpen("ws", "", "", 0, "", 80, 24, "")
	if err != nil {
		t.Fatal(err)
	}
	b.TerminalWrite(info.ID, "pwd\r")
	waitFor(t, "pwd", func() bool { return strings.Contains(em.text(info.ID), root) })
}

func TestTerminalOpenWarnsWhenTheFolderIsMissing(t *testing.T) {
	b, em := terminalBridge(t)
	root := initRepo(t, filepath.Join(t.TempDir(), "repo"))
	if _, err := b.OpenWorkspace(root); err != nil {
		t.Fatal(err)
	}
	if err := os.RemoveAll(root); err != nil {
		t.Fatal(err)
	}
	info, err := b.TerminalOpen("ws", "", "", 0, "", 80, 24, "")
	if err != nil {
		t.Fatal(err)
	}
	waitFor(t, "notice", func() bool {
		return strings.Contains(em.text(info.ID), "The repository folder does not exist; starting in ~")
	})
}

func TestTerminalOpenTypesTheCLIOrItsInstallCommand(t *testing.T) {
	b, em := terminalBridge(t)
	claude, err := b.TerminalOpen("ws", "claude", "", 0, "", 80, 24, "")
	if err != nil || claude.Title != "Claude Code" || claude.CLI != "claude" {
		t.Fatalf("claude = %+v, %v", claude, err)
	}
	// "claude" is not really installed here, so the shell answers "not found": proof it ran.
	waitFor(t, "claude ran", func() bool {
		return strings.Contains(em.text(claude.ID), "claude") && strings.Contains(em.text(claude.ID), "not found")
	})

	codex, err := b.TerminalOpen("ws", "codex", "", 0, "", 80, 24, "")
	if err != nil || codex.Title != "Codex" {
		t.Fatalf("codex = %+v, %v", codex, err)
	}
	waitFor(t, "install command typed", func() bool { return strings.Contains(em.text(codex.ID), "npm install -g @openai/codex") })
	time.Sleep(300 * time.Millisecond)
	if strings.Contains(em.text(codex.ID), "not found") || strings.Contains(em.text(codex.ID), "npm ERR") {
		t.Fatalf("install command was executed: %q", em.text(codex.ID))
	}
}

func TestTerminalErrors(t *testing.T) {
	b, _ := terminalBridge(t)
	_, err := b.TerminalOpen("ws", "nope", "", 0, "", 80, 24, "")
	assertCode(t, err, "terminal_failed")

	b.Terminals = termsvc.New(&recorder{}, termsvc.Options{Shell: "/nonexistent/shell"})
	_, err = b.TerminalOpen("ws", "", "", 0, "", 80, 24, "")
	assertCode(t, err, "terminal_failed")
	if e := err.Error(); strings.Contains(e, "/nonexistent") {
		t.Fatalf("error leaks a path: %s", e)
	}
}

func TestTerminalListAndClose(t *testing.T) {
	b, _ := terminalBridge(t)
	info, err := b.TerminalOpen("ws", "", "", 0, "", 80, 24, "")
	if err != nil {
		t.Fatal(err)
	}
	if l := b.TerminalList(); len(l) != 1 || l[0].ID != info.ID {
		t.Fatalf("list = %+v", l)
	}
	b.TerminalClose(info.ID)
	waitFor(t, "closed", func() bool { return len(b.TerminalList()) == 0 })
	b.TerminalWrite(info.ID, "x")   // closed session: ignored
	b.TerminalResize(info.ID, 1, 1) // closed session: ignored
	b.TerminalClose(info.ID)
}

func TestTerminalOpenForATask(t *testing.T) {
	b, _ := terminalBridge(t)
	info, err := b.TerminalOpen("ws", "claude", "task-12", 12, "", 80, 24, "")
	if err != nil || info.TaskID != "task-12" || info.Title != "#12 · Claude Code" {
		t.Fatalf("claude = %+v, %v", info, err)
	}
	shell, err := b.TerminalOpen("ws", "", "task-12", 12, "", 80, 24, "")
	if err != nil || shell.Title != "#12" || shell.TaskID != "task-12" {
		t.Fatalf("shell = %+v, %v", shell, err)
	}
	plain, err := b.TerminalOpen("ws", "", "", 0, "", 80, 24, "")
	if err != nil || plain.TaskID != "" || plain.Title != "Shell" {
		t.Fatalf("plain = %+v, %v", plain, err)
	}
}

func contextBridge(t *testing.T) (*bridge.Bridge, *capture, string) {
	t.Helper()
	b, em := terminalBridge(t)
	dir := filepath.Join(t.TempDir(), "Application Support", "it's here")
	b.ContextDir = dir
	return b, em, dir
}

// promptFile is the only prompt file of a task.
func promptFile(t *testing.T, dir, taskID string) string {
	t.Helper()
	files, err := filepath.Glob(filepath.Join(dir, taskID+"-*.md"))
	if err != nil || len(files) != 1 {
		t.Fatalf("prompt files = %v, %v", files, err)
	}
	return files[0]
}

// Work on this opens a new tab each time: one tab ending must not take another's prompt.
func TestEachTabOfATaskHasItsOwnPromptFile(t *testing.T) {
	b, _, dir := contextBridge(t)
	first, err := b.TerminalOpen("ws", "claude", "task-12", 12, "body", 80, 24, "")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := b.TerminalOpen("ws", "claude", "task-12", 12, "body", 80, 24, ""); err != nil {
		t.Fatal(err)
	}
	files, _ := filepath.Glob(filepath.Join(dir, "task-12-*.md"))
	if len(files) != 2 {
		t.Fatalf("files = %v", files)
	}
	for _, f := range files {
		if st, _ := os.Stat(f); st.Mode().Perm() != 0o600 {
			t.Fatalf("%s mode = %v", f, st.Mode().Perm())
		}
	}
	b.TerminalWrite(first.ID, "exit\r")
	waitFor(t, "one prompt left", func() bool {
		left, _ := filepath.Glob(filepath.Join(dir, "task-12-*.md"))
		return len(left) == 1
	})
}

func TestTerminalOpenWritesThePromptFile(t *testing.T) {
	b, em, dir := contextBridge(t)
	info, err := b.TerminalOpen("ws", "claude", "task-12", 12, "# Task #12\nbody", 80, 24, "")
	if err != nil {
		t.Fatal(err)
	}
	path := promptFile(t, dir, "task-12")
	body, err := os.ReadFile(path)
	if err != nil || string(body) != "# Task #12\nbody" {
		t.Fatalf("file = %q, %v", body, err)
	}
	if st, _ := os.Stat(path); st.Mode().Perm() != 0o600 {
		t.Fatalf("mode = %v", st.Mode().Perm())
	}
	if st, _ := os.Stat(dir); st.Mode().Perm() != 0o700 {
		t.Fatalf("dir mode = %v", st.Mode().Perm())
	}
	quoted := "'" + strings.ReplaceAll(path, "'", `'\''`) + "'"
	waitFor(t, "typed command", func() bool { return strings.Contains(em.text(info.ID), `claude "$(cat `+quoted+`)"`) })
	b.TerminalWrite(info.ID, "exit\r")
	waitFor(t, "file removed on exit", func() bool { _, err := os.Stat(path); return errors.Is(err, fs.ErrNotExist) })
}

func TestTerminalOpenPromptForShellAndMissingCLI(t *testing.T) {
	b, em, dir := contextBridge(t)
	shell, err := b.TerminalOpen("ws", "", "task-1", 1, "ctx", 80, 24, "")
	if err != nil {
		t.Fatal(err)
	}
	path := promptFile(t, dir, "task-1")
	waitFor(t, "shell notice", func() bool { return strings.Contains(em.text(shell.ID), "Task context: "+path) })
	codex, err := b.TerminalOpen("ws", "codex", "task-2", 2, "ctx", 80, 24, "")
	if err != nil {
		t.Fatal(err)
	}
	waitFor(t, "install + notice", func() bool {
		out := em.text(codex.ID)
		return strings.Contains(out, "npm install -g @openai/codex") && strings.Contains(out, "Task context: ")
	})
}

func TestTerminalOpenRejectsAnUnsafeTaskID(t *testing.T) {
	b, _, dir := contextBridge(t)
	if _, err := b.TerminalOpen("ws", "claude", "../evil", 1, "x", 80, 24, ""); err == nil {
		t.Fatal("a task id with path characters must be rejected")
	}
	if _, err := os.Stat(filepath.Join(filepath.Dir(dir), "evil.md")); err == nil {
		t.Fatal("wrote outside the context dir")
	}
}

func TestTerminalOpenWithoutContextFileStillOpens(t *testing.T) {
	b, em := terminalBridge(t)
	blocker := filepath.Join(t.TempDir(), "file")
	if err := os.WriteFile(blocker, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	b.ContextDir = filepath.Join(blocker, "sub") // cannot be created
	info, err := b.TerminalOpen("ws", "claude", "task-3", 3, "ctx", 80, 24, "")
	if err != nil {
		t.Fatal(err)
	}
	waitFor(t, "notice and bare CLI", func() bool {
		out := em.text(info.ID)
		return strings.Contains(out, "Could not write the task context") && strings.Contains(out, "claude")
	})
}

// The prompt must reach the CLI as one argument, byte for byte, whatever it contains.
func TestPromptArrivesIntactThroughARealShell(t *testing.T) {
	b, em, _ := contextBridge(t)
	bin := t.TempDir()
	// A fake "claude" on PATH that prints its first argument between markers.
	script := "#!/bin/sh\nprintf '<<%s>>' \"$1\"\n"
	if err := os.WriteFile(filepath.Join(bin, "claude"), []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	tsh := filepath.Join(t.TempDir(), "testsh")
	body := "#!/bin/sh\nPATH=" + bin + ":/usr/bin:/bin; export PATH\nexec /bin/sh -i\n"
	if err := os.WriteFile(tsh, []byte(body), 0o755); err != nil {
		t.Fatal(err)
	}
	b.Terminals = termsvc.New(em, termsvc.Options{Shell: tsh})
	t.Cleanup(b.Terminals.CloseAll)
	prompt := "line one\nsay \"hi\" $HOME `id` \\ it's\nend"
	info, err := b.TerminalOpen("ws", "claude", "task-9", 9, prompt, 200, 24, "")
	if err != nil {
		t.Fatal(err)
	}
	waitFor(t, "fake claude output", func() bool { return strings.Contains(em.text(info.ID), "<<line one") })
	out := em.text(info.ID)
	got := out[strings.LastIndex(out, "<<")+2:]
	got = got[:strings.Index(got, ">>")]
	got = strings.ReplaceAll(got, "\r\n", "\n")
	if got != prompt {
		t.Fatalf("prompt = %q, want %q", got, prompt)
	}
}

// A prompt is data, never an option: one that starts with "-" must not reach the CLI's
// argv as a flag.
func TestPromptStartingWithADashIsNotAFlag(t *testing.T) {
	b, _, dir := contextBridge(t)
	if _, err := b.TerminalOpen("ws", "claude", "task-4", 4, "--dangerously-skip-permissions", 80, 24, ""); err != nil {
		t.Fatal(err)
	}
	body, err := os.ReadFile(promptFile(t, dir, "task-4"))
	if err != nil {
		t.Fatal(err)
	}
	if strings.HasPrefix(string(body), "-") {
		t.Fatalf("prompt file starts with a dash: %q", body)
	}
	if !strings.Contains(string(body), "--dangerously-skip-permissions") {
		t.Fatalf("prompt text lost: %q", body)
	}
}

// Files left by a quit or a crash hold task text and teammates' messages: the app clears
// them when it starts, before any tab can exist, and only the .md files it writes.
func TestSweepContextRemovesLeftovers(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "context")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"task-1.md", "task-2.md", "keep.txt"} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte("x"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	bridge.SweepContext(dir)
	left, _ := os.ReadDir(dir)
	if len(left) != 1 || left[0].Name() != "keep.txt" {
		t.Fatalf("left = %v", left)
	}
	bridge.SweepContext(filepath.Join(t.TempDir(), "missing")) // no folder yet: no panic, no error
}

func TestAgentNamesComeFromTheCatalog(t *testing.T) {
	names := bridge.AgentNames()
	if len(names) != len(agentcli.Catalog) || names["claude"] != "Claude Code" || names["cursor-agent"] != "Cursor Agent" {
		t.Fatalf("names = %v", names)
	}
}

// waitingBridge runs a fake claude that prints for a moment and then waits.
func waitingBridge(t *testing.T) (*bridge.Bridge, *capture) {
	t.Helper()
	b, em, _ := contextBridge(t)
	bin := t.TempDir()
	claude := "#!/bin/sh\nfor i in 1 2 3 4 5 6 7 8; do echo line; sleep 0.05; done\nread answer\n"
	if err := os.WriteFile(filepath.Join(bin, "claude"), []byte(claude), 0o755); err != nil {
		t.Fatal(err)
	}
	tsh := filepath.Join(t.TempDir(), "testsh")
	body := "#!/bin/sh\nPATH=" + bin + ":/usr/bin:/bin; export PATH\nexec /bin/sh -i\n"
	if err := os.WriteFile(tsh, []byte(body), 0o755); err != nil {
		t.Fatal(err)
	}
	b.Terminals = termsvc.New(em, termsvc.Options{Shell: tsh, Silence: 300 * time.Millisecond,
		MinWork: 100 * time.Millisecond, Agents: bridge.AgentNames()})
	t.Cleanup(b.Terminals.CloseAll)
	return b, em
}

func (c *capture) sawWaiting() bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	return slices.Contains(c.events, "terminal:waiting")
}

func TestTabWithAPromptWaitsWithoutInput(t *testing.T) {
	b, em := waitingBridge(t)
	if _, err := b.TerminalOpen("ws", "claude", "task-12", 12, "body", 80, 24, ""); err != nil {
		t.Fatal(err)
	}
	waitFor(t, "terminal:waiting", em.sawWaiting)
}

func TestTabWithoutAPromptDoesNotWait(t *testing.T) {
	b, em := waitingBridge(t)
	info, err := b.TerminalOpen("ws", "claude", "", 0, "", 80, 24, "")
	if err != nil {
		t.Fatal(err)
	}
	waitFor(t, "the agent's output", func() bool { return strings.Contains(em.text(info.ID), "line") })
	time.Sleep(1500 * time.Millisecond)
	if em.sawWaiting() {
		t.Fatal("a tab with no prompt and no input emitted terminal:waiting")
	}
}

func TestHomeTerminalOpensInHome(t *testing.T) {
	b, em := terminalBridge(t)
	if _, err := b.OpenWorkspace(initRepo(t, t.TempDir())); err != nil {
		t.Fatal(err)
	}
	home := t.TempDir()
	t.Setenv("HOME", home)
	info, err := b.TerminalOpen("", "", "", 0, "", 80, 24, "")
	if err != nil || info.Worktree != "" {
		t.Fatalf("open = %+v, %v", info, err)
	}
	b.TerminalWrite(info.ID, "pwd\r")
	waitFor(t, "Home cwd", func() bool { return strings.Contains(em.text(info.ID), home) })
}

func TestTerminalOpensInItsWorkspace(t *testing.T) {
	b, em := terminalBridge(t)
	root := initRepo(t, t.TempDir())
	if _, err := b.OpenWorkspace(root); err != nil {
		t.Fatal(err)
	}
	w := createWorktree(t, b, "a", "a", "", "")
	if _, err := b.Snapshot("other"); err != nil {
		t.Fatal(err)
	}
	info, err := b.TerminalOpen("ws", "", "", 0, "", 80, 24, w.Path)
	if err != nil || info.Worktree != w.Path {
		t.Fatalf("open = %+v, %v", info, err)
	}
	b.TerminalWrite(info.ID, "pwd\r")
	waitFor(t, "workspace cwd", func() bool { return strings.Contains(em.text(info.ID), w.Path) })
	_, err = b.TerminalOpen("other", "", "", 0, "", 80, 24, w.Path)
	assertCode(t, err, "bad_request")
}

func TestResumeClaudeTypesTheCommand(t *testing.T) {
	b, em := terminalBridge(t)
	dir := t.TempDir()
	info, err := b.TerminalResume("ws", "claude", "abc-123", dir, 80, 24)
	if err != nil || info.Worktree != dir || info.Title != "Claude Code" {
		t.Fatalf("resume=%+v, %v", info, err)
	}
	waitFor(t, "resume command", func() bool { return strings.Contains(em.text(info.ID), "claude --resume abc-123") })
	b.TerminalWrite(info.ID, "pwd\r")
	waitFor(t, "resume cwd", func() bool { return strings.Contains(em.text(info.ID), dir) })
}
func TestResumeClaudeFolderMissing(t *testing.T) {
	b, _ := terminalBridge(t)
	_, err := b.TerminalResume("ws", "claude", "abc-123", filepath.Join(t.TempDir(), "gone"), 80, 24)
	assertCode(t, err, "session_folder_missing")
	if len(b.TerminalList()) != 0 {
		t.Fatal("opened a PTY")
	}
}
func TestResumeNotInstalled(t *testing.T) {
	b, _ := terminalBridge(t)
	_, err := b.TerminalResume("ws", "codex", "abc-123", t.TempDir(), 80, 24)
	assertCode(t, err, "cli_missing")
}
func TestResumeBadID(t *testing.T) {
	b, _ := terminalBridge(t)
	for _, pair := range [][2]string{{"claude", "a;rm"}, {"shell", "abc"}, {"claude", ""}} {
		_, err := b.TerminalResume("ws", pair[0], pair[1], t.TempDir(), 80, 24)
		assertCode(t, err, "bad_session")
	}
}
func TestResumeCodexFolderMissing(t *testing.T) {
	b, em := terminalBridge(t)
	detector := filepath.Join(t.TempDir(), "detector")
	if err := os.WriteFile(detector, []byte("#!/bin/sh\nprintf '__teamup__\\tcodex\\t/bin/codex\\n'\n"), 0755); err != nil {
		t.Fatal(err)
	}
	b.CLIs = &agentcli.Detector{Shell: detector}
	root := initRepo(t, t.TempDir())
	if _, err := b.OpenWorkspace(root); err != nil {
		t.Fatal(err)
	}
	gone := filepath.Join(t.TempDir(), "gone")
	info, err := b.TerminalResume("ws", "codex", "abc-123", gone, 80, 24)
	if err != nil || info.Worktree != root {
		t.Fatalf("resume=%+v, %v", info, err)
	}
	waitFor(t, "codex resume", func() bool { return strings.Contains(em.text(info.ID), "codex resume abc-123") })
	if !strings.HasPrefix(em.text(info.ID), "Folder "+gone+" no longer exists · Resumed in "+root) {
		t.Fatal("missing first notice")
	}
}

func TestResumeInAnotherWorkspace(t *testing.T) {
	b, em := terminalBridge(t)
	root := initRepo(t, t.TempDir())
	if _, err := b.OpenWorkspace(root); err != nil {
		t.Fatal(err)
	}
	w := createWorktree(t, b, "resume", "resume", "", "")
	if _, err := b.Snapshot("other"); err != nil {
		t.Fatal(err)
	}
	info, err := b.TerminalResume("ws", "claude", "abc-123", w.Path, 80, 24)
	if err != nil || info.Worktree != w.Path {
		t.Fatalf("resume=%+v,%v", info, err)
	}
	b.TerminalWrite(info.ID, "pwd\r")
	waitFor(t, "resumed workspace cwd", func() bool { return strings.Contains(em.text(info.ID), w.Path) })
}

func TestResumedTerminalScansItsWorkspacePushes(t *testing.T) {
	b, srv, mine := linkedCloneWithServer(t)
	tsh := filepath.Join(t.TempDir(), "testsh")
	if err := os.WriteFile(tsh, []byte("#!/bin/sh\nPATH=/usr/bin:/bin; export PATH\nexec /bin/sh -i\n"), 0755); err != nil {
		t.Fatal(err)
	}
	b.Terminals = termsvc.New(&capture{data: map[string][]byte{}}, termsvc.Options{Shell: tsh})
	t.Cleanup(b.Terminals.CloseAll)
	detect := filepath.Join(t.TempDir(), "detect")
	if err := os.WriteFile(detect, []byte("#!/bin/sh\nprintf '__teamup__\\tclaude\\t/bin/claude\\n'\n"), 0755); err != nil {
		t.Fatal(err)
	}
	b.CLIs = &agentcli.Detector{Shell: detect}
	if err := b.Resume("ws", 0); err != nil {
		t.Fatal(err)
	}
	if _, err := b.GitSync(); err != nil {
		t.Fatal(err)
	}
	if _, err := b.Snapshot("other"); err != nil {
		t.Fatal(err)
	}
	info, err := b.TerminalResume("ws", "claude", "abc-123", mine, 80, 24)
	if err != nil {
		t.Fatal(err)
	}
	commitAndPush(t, mine, "resumed-background.txt")
	b.TerminalWrite(info.ID, "exit\r")
	waitPushes(t, srv.AcceptedIDs, 1)
}
