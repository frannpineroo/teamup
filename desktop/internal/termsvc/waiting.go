package termsvc

import (
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

// Waiting is the terminal:waiting event: the agent in this tab finished its turn. CLI is
// the agent's display name.
type Waiting struct {
	ID  string `json:"id"`
	CLI string `json:"cli"`
}

// turn decides when a tab is waiting for the user. It looks only at the terminal, never at
// a particular CLI: work is output that goes on for a while after the user's input, and the
// end of it is silence or a bell.
type State struct {
	ID    string `json:"id"`
	State string `json:"state"`
}

type turn struct {
	probed    bool
	quieted   bool
	armed     bool // the user sent something since the last notice
	lastInput time.Time
	lastOut   time.Time
	bells     bellScanner
}

// terminalReports matches what xterm sends on its own: focus, mouse, and the answers to
// queries from the program. Keys, even escape sequences like the arrows, do not match.
var terminalReports = regexp.MustCompile(`^(?:` +
	`\x1b\[[IO]` +
	`|\x1b\[M(?s:.{3})` +
	`|\x1b\[<[0-9;]*[Mm]` +
	`|\x1b\[[?>]?[0-9;]*(?:\$y|[cnRt])` +
	`|\x1b[\]P][^\x07\x1b]*(?:\x07|\x1b\\)` +
	`)+$`)

func (t *turn) input(b []byte, now time.Time) {
	if len(b) == 0 || terminalReports.Match(b) {
		return
	}
	t.armed = true
	t.probed = false
	t.lastInput = now
}

// output returns true when b rings the bell during an armed turn.
func (t *turn) output(b []byte, now time.Time) bool {
	t.lastOut = now
	t.quieted = false
	return t.bells.scan(b) && t.armed
}

// silent requires minWork of output after the input, so the echo of typing is not work.
func (t *turn) silent(now time.Time, silence, minWork time.Duration) bool {
	return t.armed && t.lastOut.Sub(t.lastInput) >= minWork && now.Sub(t.lastOut) >= silence
}

func (t *turn) beganWork(now time.Time, minWork time.Duration) bool {
	if !t.armed || t.probed || t.lastOut.Before(t.lastInput.Add(minWork)) || now.Before(t.lastOut) {
		return false
	}
	t.probed = true
	return true
}
func (t *turn) quiet(now time.Time, silence time.Duration) bool {
	if t.quieted || t.lastOut.IsZero() || now.Sub(t.lastOut) < silence {
		return false
	}
	t.quieted = true
	return true
}

const (
	scanText = iota
	scanEscape
	scanOSC
)

// bellScanner finds BEL, OSC 9 and OSC 777 in the output. It keeps its state between reads:
// a BEL ending a title (OSC 0, which agents update constantly) must not read as a bell when
// the title is split across two reads.
type bellScanner struct {
	state int
	head  []byte // the start of the OSC being read, enough to tell which one it is
}

func (s *bellScanner) scan(b []byte) bool {
	rang := false
	for _, c := range b {
		switch s.state {
		case scanText:
			if c == 0x07 {
				rang = true
			} else if c == 0x1b {
				s.state = scanEscape
			}
		case scanEscape:
			if c == ']' {
				s.state = scanOSC
				s.head = s.head[:0]
			} else if c != 0x1b {
				s.state = scanText
			}
		case scanOSC:
			if c == 0x07 || c == 0x1b {
				rang = rang || oscNotifies(string(s.head))
				s.state = scanText
				if c == 0x1b {
					s.state = scanEscape
				}
			} else if len(s.head) < 8 {
				s.head = append(s.head, c)
			}
		}
	}
	return rang
}

// oscNotifies leaves out OSC 9;4, a progress bar some CLIs update while they work.
func oscNotifies(head string) bool {
	if head == "9;4" || strings.HasPrefix(head, "9;4;") {
		return false
	}
	return strings.HasPrefix(head, "9;") || strings.HasPrefix(head, "777;")
}

// agentIn returns the display name of the first process whose program is an agent, given the
// argv of each process. An argument is not the program: "npm install -g @openai/codex" is npm.
func agentIn(processes [][]string, agents map[string]string) (string, bool) {
	for _, argv := range processes {
		if name, ok := agents[filepath.Base(program(argv))]; ok {
			return name, true
		}
	}
	return "", false
}

// interpreters run another program named in their arguments: npm installs an agent as
// "node /…/bin/codex", and a script runs as "/bin/sh /…/claude".
var interpreters = regexp.MustCompile(`^(?:node|bun|deno|python[0-9.]*|sh|bash|zsh|dash)$`)

// program returns the word of argv that names what is running.
func program(argv []string) string {
	if len(argv) == 0 {
		return ""
	}
	if !interpreters.MatchString(filepath.Base(argv[0])) {
		return argv[0]
	}
	for _, word := range argv[1:] {
		if !strings.HasPrefix(word, "-") {
			return word
		}
	}
	return ""
}
