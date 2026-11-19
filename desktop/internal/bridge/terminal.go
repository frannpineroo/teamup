package bridge

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"github.com/frannpineroo/teamup/desktop/internal/agentcli"
	"github.com/frannpineroo/teamup/desktop/internal/termsvc"
)

const missingFolderNotice = "The repository folder does not exist; starting in ~"

var (
	errTerminalFailed      = &Error{Code: "terminal_failed", Message: "could not start the terminal"}
	errTerminalUnsupported = &Error{Code: "terminal_unsupported", Message: "the terminal is not available on this platform"}
)

func (b *Bridge) TerminalSupported() bool { return b.Terminals.Supported() }

func (b *Bridge) AgentCLIs(refresh bool) agentcli.Result {
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	return b.CLIs.Detect(ctx, refresh)
}

var safeTaskID = regexp.MustCompile(`^[A-Za-z0-9_-]+$`)

// TerminalOpen starts a shell in the specified workspace's clone (or ~). With a cli id it
// types that CLI's binary and Enter when it is installed, or only its install command
// when it is not: teamup never runs an install on its own. With a task, the tab belongs to
// it: the frontend shows its owner as working on that task while the tab lives. With a
// prompt, the CLI starts with it as its first message (see writeContext). worktree is the
// folder of one of the clone's worktrees, empty for the clone itself; any other folder is
// refused, so an agent never lands somewhere it was not sent.
func (b *Bridge) TerminalOpen(workspaceID, cli, taskID string, taskSeq int, prompt string, cols, rows int, worktree string) (termsvc.Info, error) {
	if !b.Terminals.Supported() {
		return termsvc.Info{}, errTerminalUnsupported
	}
	if taskID != "" && !safeTaskID.MatchString(taskID) {
		return termsvc.Info{}, &Error{Code: "bad_request", Message: "invalid task id"}
	}
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	if worktree != "" && !b.isWorktree(ctx, workspaceID, worktree) {
		return termsvc.Info{}, errNoWorktree
	}
	var notices []string
	ctxFile := ""
	if prompt != "" && taskID != "" {
		if path, err := b.writeContext(taskID, prompt); err != nil {
			notices = append(notices, "Could not write the task context")
		} else {
			ctxFile = path
		}
	}
	// A tab may push (an agent often does): read the reflog when it ends.
	onExit := func() { b.scanPushes(workspaceID) }
	if ctxFile != "" {
		onExit = func() {
			_ = os.Remove(ctxFile)
			b.scanPushes(workspaceID)
		}
	}
	opts := termsvc.OpenOptions{CLI: cli, Title: "Shell", TaskID: taskID, Cols: cols, Rows: rows, OnExit: onExit}
	installed := false
	if cli != "" {
		c, ok := agentcli.Find(cli)
		if !ok {
			return termsvc.Info{}, errTerminalFailed
		}
		opts.Title = c.Name
		opts.Input = c.InstallCommand
		for _, s := range b.CLIs.Detect(ctx, false).CLIs {
			if s.ID == cli && s.Installed {
				installed = true
				opts.Input = c.Binary + "\r"
				if ctxFile != "" {
					opts.Input = launchWithPrompt(c, ctxFile)
					opts.Armed = true
				}
			}
		}
	}
	if ctxFile != "" && !installed {
		notices = append(notices, "Task context: "+ctxFile)
	}
	if taskID != "" {
		if cli == "" {
			opts.Title = fmt.Sprintf("#%d", taskSeq)
		} else {
			opts.Title = fmt.Sprintf("#%d · %s", taskSeq, opts.Title)
		}
	}
	dir, dirNotice, linked := b.terminalDir(ctx, workspaceID)
	opts.Dir = dir
	if linked {
		opts.Worktree = dir
	}
	if worktree != "" {
		opts.Dir, opts.Worktree, dirNotice = worktree, worktree, ""
	}
	if dirNotice != "" {
		notices = append([]string{dirNotice}, notices...)
	}
	opts.Notice = strings.Join(notices, "\r\n")
	info, err := b.Terminals.Open(opts)
	if errors.Is(err, termsvc.ErrUnsupported) {
		return termsvc.Info{}, errTerminalUnsupported
	}
	if err != nil {
		if ctxFile != "" {
			_ = os.Remove(ctxFile)
		}
		return termsvc.Info{}, errTerminalFailed
	}
	if installed && opts.Worktree != "" {
		b.runs.open(info.ID, workspaceID, cli, taskID, opts.Worktree, false)
	}
	return info, nil
}

// writeContext stores a task prompt outside the repository, readable only by the user.
func (b *Bridge) writeContext(taskID, prompt string) (string, error) {
	dir := b.ContextDir
	if dir == "" {
		base, err := os.UserConfigDir()
		if err != nil {
			return "", err
		}
		dir = filepath.Join(base, "teamup", "context")
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}
	if err := os.Chmod(dir, 0o700); err != nil { // MkdirAll keeps an existing folder's mode
		return "", err
	}
	// The file becomes one argv word of the CLI: a leading "-" would read as an option.
	if strings.HasPrefix(prompt, "-") {
		prompt = " " + prompt
	}
	// One file per tab: each is deleted when its tab ends, and a task can have several tabs.
	file, err := os.CreateTemp(dir, taskID+"-*.md") // mode 0600
	if err != nil {
		return "", err
	}
	defer file.Close()
	if _, err := file.WriteString(prompt); err != nil {
		_ = os.Remove(file.Name())
		return "", err
	}
	return file.Name(), nil
}

// SweepContext deletes the task prompts left in dir by a quit or a crash. main calls it
// at start, before any tab exists, and after closing every tab at shutdown. A function,
// not a method, so it is not bound on window.teamup.
func SweepContext(dir string) {
	files, _ := filepath.Glob(filepath.Join(dir, "*.md"))
	for _, f := range files {
		_ = os.Remove(f)
	}
}

// launchWithPrompt types the CLI with the prompt file's contents as its first message.
// The contents never pass through the shell parser: "$(cat …)" expands to one word.
func launchWithPrompt(c agentcli.CLI, path string) string {
	quoted := "'" + strings.ReplaceAll(path, "'", `'\''`) + "'"
	arg := `"$(cat ` + quoted + `)"`
	if c.PromptFlag != "" {
		arg = c.PromptFlag + " " + arg
	}
	return c.Binary + " " + arg + "\r"
}

// terminalDir is the linked clone when there is one, else the home folder.
func (b *Bridge) terminalDir(ctx context.Context, id string) (dir, notice string, linked bool) {
	home, _ := os.UserHomeDir()
	if id == "" {
		return home, "", false
	}
	path, ok, err := b.store.WorkspaceFolder(ctx, id)
	if err != nil || !ok {
		return home, "", false
	}
	if st, err := os.Stat(path); err != nil || !st.IsDir() {
		return home, missingFolderNotice, false
	}
	return path, "", true
}

func (b *Bridge) TerminalWrite(id, data string)            { b.Terminals.Write(id, data) }
func (b *Bridge) TerminalResize(id string, cols, rows int) { b.Terminals.Resize(id, cols, rows) }
func (b *Bridge) TerminalList() []termsvc.Info             { return b.Terminals.List() }

// TerminalClose ends a tab. An agent still running in it is a cancelled run.
func (b *Bridge) TerminalClose(id string) {
	if slices.ContainsFunc(b.Terminals.List(), func(i termsvc.Info) bool { return i.ID == id }) {
		b.runs.closed(id)
	}
	b.Terminals.Close(id)
}

var safeSessionID = regexp.MustCompile(`^[A-Za-z0-9-]+$`)

// TerminalResume starts an interactive agent session without changing the active workspace.
func (b *Bridge) TerminalResume(workspaceID, agent, sessionID, dir string, cols, rows int) (termsvc.Info, error) {
	if (agent != "claude" && agent != "codex") || !safeSessionID.MatchString(sessionID) {
		return termsvc.Info{}, &Error{Code: "bad_session", Message: "invalid agent or session id"}
	}
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	c, _ := agentcli.Find(agent)
	installed := false
	for _, cli := range b.CLIs.Detect(ctx, false).CLIs {
		if cli.ID == agent && cli.Installed {
			installed = true
		}
	}
	if !installed {
		return termsvc.Info{}, &Error{Code: "cli_missing", Message: c.Name + " not installed"}
	}
	if !b.Terminals.Supported() {
		return termsvc.Info{}, errTerminalUnsupported
	}
	notice := ""
	if st, err := os.Stat(dir); err != nil || !st.IsDir() {
		if agent == "claude" {
			return termsvc.Info{}, &Error{Code: "session_folder_missing", Message: "Folder deleted"}
		}
		old := dir
		dir, _, _ = b.terminalDir(ctx, workspaceID)
		notice = fmt.Sprintf("Folder %s no longer exists · Resumed in %s", old, dir)
	}
	command := c.Binary + " --resume " + sessionID + "\r"
	if agent == "codex" {
		command = c.Binary + " resume " + sessionID + "\r"
	}
	info, err := b.Terminals.Open(termsvc.OpenOptions{CLI: agent, Title: c.Name, Dir: dir, Worktree: dir,
		Cols: cols, Rows: rows, Input: command, Notice: notice, OnExit: func() { b.scanPushes(workspaceID) }})
	if errors.Is(err, termsvc.ErrUnsupported) {
		return termsvc.Info{}, errTerminalUnsupported
	}
	if err != nil {
		return termsvc.Info{}, errTerminalFailed
	}
	b.runs.open(info.ID, workspaceID, agent, "", dir, true)
	return info, nil
}
