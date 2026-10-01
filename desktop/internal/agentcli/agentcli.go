// Package agentcli knows which agent CLIs teamup can open in a terminal and finds out which
// of them are installed. GUI apps started from the Finder do not inherit the user's shell
// PATH, so detection asks the user's login shell.
package agentcli

import (
	"context"
	"os"
	"sync"
	"time"
)

// PromptFlag passes an initial prompt and stays interactive; empty means a positional
// argument.
type CLI struct {
	ID, Name, Binary, InstallCommand, PromptFlag string
}

// Catalog is the menu order. Install commands are the vendors' official ones for macOS and Linux.
var Catalog = []CLI{
	{ID: "claude", Name: "Claude Code", Binary: "claude", InstallCommand: "curl -fsSL https://claude.ai/install.sh | bash"},
	{ID: "codex", Name: "Codex", Binary: "codex", InstallCommand: "npm install -g @openai/codex"},
	{ID: "cursor", Name: "Cursor Agent", Binary: "cursor-agent", InstallCommand: "curl https://cursor.com/install -fsS | bash"},
	{ID: "gemini", Name: "Gemini CLI", Binary: "gemini", InstallCommand: "npm install -g @google/gemini-cli", PromptFlag: "-i"},
	{ID: "opencode", Name: "opencode", Binary: "opencode", InstallCommand: "curl -fsSL https://opencode.ai/install | bash", PromptFlag: "--prompt"},
}

func Find(id string) (CLI, bool) {
	for _, c := range Catalog {
		if c.ID == id {
			return c, true
		}
	}
	return CLI{}, false
}

type Status struct {
	ID             string `json:"id"`
	Name           string `json:"name"`
	Installed      bool   `json:"installed"`
	InstallCommand string `json:"installCommand"`
}

type Result struct {
	CLIs   []Status `json:"clis"`
	Failed bool     `json:"failed"`
}

const marker = "__teamup__"

// Detector runs one login shell per detection and caches the answer for the app's lifetime.
type Detector struct {
	Shell   string                       // "" means $SHELL, then /bin/sh
	Args    func(script string) []string // nil means -lic <script>
	Timeout time.Duration                // 0 means 5s

	mu     sync.Mutex
	cached *Result
}

func (d *Detector) Detect(ctx context.Context, refresh bool) Result {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.cached != nil && !refresh {
		return *d.cached
	}
	found, err := d.run(ctx)
	r := Result{Failed: err != nil}
	for _, c := range Catalog {
		r.CLIs = append(r.CLIs, Status{ID: c.ID, Name: c.Name, Installed: found[c.Binary], InstallCommand: c.InstallCommand})
	}
	d.cached = &r
	return r
}

func shellPath(s string) string {
	if s != "" {
		return s
	}
	if env := os.Getenv("SHELL"); env != "" {
		return env
	}
	return "/bin/sh"
}
