package bridge

import (
	"context"
	"errors"
	"fmt"
	"os"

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

// TerminalOpen starts a shell in the active workspace's clone (or ~). With a cli id it
// types that CLI's binary and Enter when it is installed, or only its install command
// when it is not: teamup never runs an install on its own. With a task, the tab belongs to
// it: the frontend shows its owner as working on that task while the tab lives.
func (b *Bridge) TerminalOpen(cli, taskID string, taskSeq, cols, rows int) (termsvc.Info, error) {
	if !b.Terminals.Supported() {
		return termsvc.Info{}, errTerminalUnsupported
	}
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	// A tab may push (an agent often does): read the reflog when it ends.
	opts := termsvc.OpenOptions{CLI: cli, Title: "Shell", TaskID: taskID, Cols: cols, Rows: rows, OnExit: b.scanPushes}
	if cli != "" {
		c, ok := agentcli.Find(cli)
		if !ok {
			return termsvc.Info{}, errTerminalFailed
		}
		opts.Title = c.Name
		opts.Input = c.InstallCommand
		for _, s := range b.CLIs.Detect(ctx, false).CLIs {
			if s.ID == cli && s.Installed {
				opts.Input = c.Binary + "\r"
			}
		}
	}
	if taskID != "" {
		if cli == "" {
			opts.Title = fmt.Sprintf("#%d", taskSeq)
		} else {
			opts.Title = fmt.Sprintf("#%d · %s", taskSeq, opts.Title)
		}
	}
	opts.Dir, opts.Notice = b.terminalDir(ctx)
	info, err := b.Terminals.Open(opts)
	if errors.Is(err, termsvc.ErrUnsupported) {
		return termsvc.Info{}, errTerminalUnsupported
	}
	if err != nil {
		return termsvc.Info{}, errTerminalFailed
	}
	return info, nil
}

// terminalDir is the linked clone when there is one, else the home folder.
func (b *Bridge) terminalDir(ctx context.Context) (dir, notice string) {
	home, _ := os.UserHomeDir()
	id := b.activeID()
	if id == "" {
		return home, ""
	}
	path, ok, err := b.store.WorkspaceFolder(ctx, id)
	if err != nil || !ok {
		return home, ""
	}
	if st, err := os.Stat(path); err != nil || !st.IsDir() {
		return home, missingFolderNotice
	}
	return path, ""
}

func (b *Bridge) TerminalWrite(id, data string)            { b.Terminals.Write(id, data) }
func (b *Bridge) TerminalResize(id string, cols, rows int) { b.Terminals.Resize(id, cols, rows) }
func (b *Bridge) TerminalClose(id string)                  { b.Terminals.Close(id) }
func (b *Bridge) TerminalList() []termsvc.Info             { return b.Terminals.List() }
