//go:build !windows

package termsvc_test

import (
	"bytes"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"

	"github.com/frannpineroo/teamup/desktop/internal/termsvc"
)

type sink struct {
	mu      sync.Mutex
	out     map[string]*bytes.Buffer
	exits   map[string]int
	sizes   []int
	waiting []termsvc.Waiting
	states  []termsvc.State
}

func newSink() *sink { return &sink{out: map[string]*bytes.Buffer{}, exits: map[string]int{}} }

func (s *sink) Emit(name string, data any) {
	s.mu.Lock()
	defer s.mu.Unlock()
	switch d := data.(type) {
	case termsvc.Data:
		if s.out[d.ID] == nil {
			s.out[d.ID] = &bytes.Buffer{}
		}
		s.out[d.ID].Write(d.Data)
		s.sizes = append(s.sizes, len(d.Data))
	case termsvc.Exit:
		s.exits[d.ID] = d.Code
	case termsvc.State:
		s.states = append(s.states, d)
	case termsvc.Waiting:
		s.waiting = append(s.waiting, d)
	}
}

func (s *sink) waits() []termsvc.Waiting {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]termsvc.Waiting(nil), s.waiting...)
}

// fakeProgram puts a script on PATH that prints for 400 ms and then waits for a line.
func fakeProgram(t *testing.T, name string) {
	t.Helper()
	dir := t.TempDir()
	script := "#!/bin/sh\nfor i in 1 2 3 4 5 6 7 8; do echo line; sleep 0.05; done\nread answer\n"
	if err := os.WriteFile(filepath.Join(dir, name), []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", dir+string(os.PathListSeparator)+os.Getenv("PATH"))
}

func waitingOptions() termsvc.Options {
	return termsvc.Options{Silence: 300 * time.Millisecond, MinWork: 100 * time.Millisecond,
		Agents: map[string]string{"fakeagent": "Fake Agent"}}
}

func TestCloseWorktreeEndsOnlyThoseAndWaits(t *testing.T) {
	em := newSink()
	s := service(t, em, termsvc.Options{KillAfter: 300 * time.Millisecond})
	inside := open(t, s, termsvc.OpenOptions{Worktree: "/w/a"})
	other := open(t, s, termsvc.OpenOptions{Worktree: "/w/b"})
	s.Write(inside.ID, "trap '' HUP; sleep 30\r")
	eventually(t, "the program to start", func() bool { return strings.Contains(em.text(inside.ID), "sleep 30") })
	time.Sleep(100 * time.Millisecond)
	s.CloseWorktree("/w/a")
	for _, tab := range s.List() {
		if tab.ID == inside.ID && tab.Active {
			t.Fatal("CloseWorktree returned with a program still running")
		}
	}
	eventually(t, "the tab to go", func() bool { _, gone := em.exit(inside.ID); return gone })
	if _, gone := em.exit(other.ID); gone {
		t.Fatal("closed another worktree's tab")
	}
}

func TestWaitingIsEmittedForAnAgent(t *testing.T) {
	fakeProgram(t, "fakeagent")
	em := newSink()
	s := service(t, em, waitingOptions())
	info := open(t, s, termsvc.OpenOptions{})
	s.Write(info.ID, "fakeagent\r")
	eventually(t, "terminal:waiting", func() bool { return len(em.waits()) > 0 })
	time.Sleep(600 * time.Millisecond)
	got := em.waits()
	if len(got) != 1 || got[0] != (termsvc.Waiting{ID: info.ID, CLI: "Fake Agent"}) {
		t.Fatalf("waiting = %+v", got)
	}
}

func TestNoWaitingForAPlainProgram(t *testing.T) {
	fakeProgram(t, "slowprint")
	em := newSink()
	s := service(t, em, waitingOptions())
	info := open(t, s, termsvc.OpenOptions{})
	s.Write(info.ID, "slowprint\r")
	eventually(t, "the program's output", func() bool { return strings.Contains(em.text(info.ID), "line") })
	time.Sleep(1500 * time.Millisecond)
	if got := em.waits(); len(got) != 0 {
		t.Fatalf("waiting = %+v", got)
	}
}

func TestArmedTabWaitsWithoutInput(t *testing.T) {
	fakeProgram(t, "fakeagent")
	em := newSink()
	s := service(t, em, waitingOptions())
	open(t, s, termsvc.OpenOptions{Input: "fakeagent\r", Armed: true})
	eventually(t, "terminal:waiting", func() bool { return len(em.waits()) > 0 })
}

func TestUnarmedTabDoesNotWait(t *testing.T) {
	fakeProgram(t, "fakeagent")
	em := newSink()
	s := service(t, em, waitingOptions())
	info := open(t, s, termsvc.OpenOptions{Input: "fakeagent\r"})
	eventually(t, "the program's output", func() bool { return strings.Contains(em.text(info.ID), "line") })
	time.Sleep(1500 * time.Millisecond)
	if got := em.waits(); len(got) != 0 {
		t.Fatalf("waiting = %+v", got)
	}
}

func (s *sink) text(id string) string {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.out[id] == nil {
		return ""
	}
	return s.out[id].String()
}

func (s *sink) exit(id string) (int, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	c, ok := s.exits[id]
	return c, ok
}

func eventually(t *testing.T, what string, cond func() bool) {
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

func open(t *testing.T, s *termsvc.Service, o termsvc.OpenOptions) termsvc.Info {
	t.Helper()
	if o.Dir == "" {
		o.Dir = t.TempDir()
	}
	if o.Cols == 0 {
		o.Cols, o.Rows = 80, 24
	}
	info, err := s.Open(o)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close(info.ID) })
	return info
}

func service(t *testing.T, em termsvc.Emitter, opts termsvc.Options) *termsvc.Service {
	t.Helper()
	if opts.Shell == "" {
		opts.Shell = "/bin/sh"
	}
	s := termsvc.New(em, opts)
	t.Cleanup(s.CloseAll)
	return s
}

func TestOpenRunsInDirAndEchoes(t *testing.T) {
	em := newSink()
	s := service(t, em, termsvc.Options{})
	dir := t.TempDir()
	info := open(t, s, termsvc.OpenOptions{Title: "Shell", Dir: dir})
	if info.ID == "" || info.Title != "Shell" || info.CLI != "" {
		t.Fatalf("info = %+v", info)
	}
	s.Write(info.ID, "pwd; echo hi-$((40+2))\r")
	eventually(t, "output", func() bool { return strings.Contains(em.text(info.ID), "hi-42") })
	if !strings.Contains(em.text(info.ID), dir) {
		t.Fatalf("output %q does not show the working directory %q", em.text(info.ID), dir)
	}
}

func TestInputIsTypedOnStart(t *testing.T) {
	em := newSink()
	s := service(t, em, termsvc.Options{})
	submitted := open(t, s, termsvc.OpenOptions{Input: "echo ran-$((1+1))\r"})
	eventually(t, "submitted input ran", func() bool { return strings.Contains(em.text(submitted.ID), "ran-2") })

	pending := open(t, s, termsvc.OpenOptions{Input: "echo never-$((2+2))"})
	eventually(t, "input echoed", func() bool { return strings.Contains(em.text(pending.ID), "echo never-$((2+2))") })
	time.Sleep(300 * time.Millisecond)
	if strings.Contains(em.text(pending.ID), "never-4") {
		t.Fatal("input without \\r was executed")
	}
}

func TestNoticeComesFirst(t *testing.T) {
	em := newSink()
	s := service(t, em, termsvc.Options{})
	info := open(t, s, termsvc.OpenOptions{Notice: "The repository folder does not exist; starting in ~"})
	eventually(t, "notice", func() bool {
		return strings.HasPrefix(em.text(info.ID), "The repository folder does not exist; starting in ~\r\n")
	})
}

func TestExitCodeIsEmittedAndSessionRemoved(t *testing.T) {
	em := newSink()
	s := service(t, em, termsvc.Options{})
	info := open(t, s, termsvc.OpenOptions{})
	s.Write(info.ID, "exit 3\r")
	eventually(t, "exit", func() bool { _, ok := em.exit(info.ID); return ok })
	if code, _ := em.exit(info.ID); code != 3 {
		t.Fatalf("code = %d", code)
	}
	if len(s.List()) != 0 {
		t.Fatalf("list = %+v", s.List())
	}
	s.Write(info.ID, "echo late\r") // unknown session: ignored, no panic
	s.Resize(info.ID, 100, 30)
	s.Close(info.ID)
}

func TestResizeReachesTheShell(t *testing.T) {
	em := newSink()
	s := service(t, em, termsvc.Options{})
	info := open(t, s, termsvc.OpenOptions{})
	s.Resize(info.ID, 123, 45)
	s.Write(info.ID, "stty size\r")
	eventually(t, "new size", func() bool { return strings.Contains(em.text(info.ID), "45 123") })
}

func TestActiveWhileAForegroundProgramRuns(t *testing.T) {
	em := newSink()
	s := service(t, em, termsvc.Options{})
	info := open(t, s, termsvc.OpenOptions{CLI: "claude", Title: "Claude Code"})
	eventually(t, "prompt", func() bool { return em.text(info.ID) != "" })
	if l := s.List(); len(l) != 1 || l[0].Active || l[0].CLI != "claude" {
		t.Fatalf("idle list = %+v", l)
	}
	s.Write(info.ID, "sleep 30\r")
	eventually(t, "active", func() bool { l := s.List(); return len(l) == 1 && l[0].Active })
}

func TestCloseKillsTheForegroundProgram(t *testing.T) {
	em := newSink()
	s := service(t, em, termsvc.Options{KillAfter: 500 * time.Millisecond})
	info := open(t, s, termsvc.OpenOptions{})
	// The child ignores SIGHUP so only the SIGKILL fallback can end it.
	// printf builds "pid=" at run time, so the echoed command line never matches.
	s.Write(info.ID, "sh -c 'trap \"\" HUP; printf \"p%sd=%s\\n\" i $$; exec sleep 300'\r")
	pidRe := regexp.MustCompile(`pid=(\d+)`)
	var pid int
	eventually(t, "child pid", func() bool {
		m := pidRe.FindStringSubmatch(em.text(info.ID))
		if m == nil {
			return false
		}
		pid, _ = strconv.Atoi(m[1])
		return pid > 0
	})
	s.Close(info.ID)
	eventually(t, "child gone", func() bool { return syscall.Kill(pid, 0) != nil })
	eventually(t, "exit event", func() bool { _, ok := em.exit(info.ID); return ok })
}

func TestOutputIsChunkedBySize(t *testing.T) {
	em := newSink()
	s := service(t, em, termsvc.Options{MaxChunk: 1024, Flush: time.Second})
	info := open(t, s, termsvc.OpenOptions{})
	s.Write(info.ID, "i=0; while [ $i -lt 400 ]; do echo 0123456789abcdef; i=$((i+1)); done; echo done-$((5*5))\r")
	eventually(t, "all output", func() bool { return strings.Contains(em.text(info.ID), "done-25") })
	em.mu.Lock()
	defer em.mu.Unlock()
	for _, n := range em.sizes {
		if n > 1024 {
			t.Fatalf("chunk of %d bytes exceeds MaxChunk", n)
		}
	}
}

func TestOpenFailsWithABadShell(t *testing.T) {
	s := service(t, newSink(), termsvc.Options{Shell: "/nonexistent/shell"})
	if _, err := s.Open(termsvc.OpenOptions{Dir: t.TempDir(), Cols: 80, Rows: 24}); err == nil {
		t.Fatal("expected an error")
	}
	if !s.Supported() {
		t.Fatal("unix must be supported")
	}
}

// A background job keeps the terminal open after the shell exits (bash leaves it running
// by default); the tab must still learn that its shell is gone.
func TestExitIsReportedWhileABackgroundJobHoldsTheTerminal(t *testing.T) {
	em := newSink()
	s := service(t, em, termsvc.Options{Shell: "/bin/bash"})
	info := open(t, s, termsvc.OpenOptions{})
	s.Write(info.ID, "sleep 30 & printf \"b%sg=%s\\n\" p $!\r")
	pidRe := regexp.MustCompile(`bpg=(\d+)`)
	var pid int
	eventually(t, "background pid", func() bool {
		m := pidRe.FindStringSubmatch(em.text(info.ID))
		if m == nil {
			return false
		}
		pid, _ = strconv.Atoi(m[1])
		return pid > 0
	})
	t.Cleanup(func() { _ = syscall.Kill(pid, syscall.SIGKILL) })
	s.Write(info.ID, "exit 7\r")
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		if code, ok := em.exit(info.ID); ok {
			if code != 7 {
				t.Fatalf("code = %d", code)
			}
			if len(s.List()) != 0 {
				t.Fatalf("list = %+v", s.List())
			}
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("no exit event while the background job still holds the terminal")
}

// The foreground program gets the grace period to finish after SIGHUP even when the shell
// itself exits right away.
func TestCloseGivesTheForegroundProgramItsGracePeriod(t *testing.T) {
	em := newSink()
	s := service(t, em, termsvc.Options{KillAfter: 2 * time.Second})
	info := open(t, s, termsvc.OpenOptions{})
	done := filepath.Join(t.TempDir(), "done")
	s.Write(info.ID, "sh -c 'trap \"sleep 0.5; echo ok > "+done+"; exit 0\" HUP; printf \"r%sady\\n\" e; while :; do sleep 0.1; done'\r")
	eventually(t, "child ready", func() bool {
		return strings.Contains(em.text(info.ID), "ready\r\n") || strings.Contains(em.text(info.ID), "ready\n")
	})
	s.Close(info.ID)
	eventually(t, "child finished its HUP handler", func() bool {
		_, err := os.Stat(done)
		return err == nil
	})
}

func TestOpenKeepsTheTask(t *testing.T) {
	s := service(t, newSink(), termsvc.Options{})
	info := open(t, s, termsvc.OpenOptions{CLI: "claude", Title: "#12 · Claude Code", TaskID: "task-12"})
	if info.TaskID != "task-12" {
		t.Fatalf("info = %+v", info)
	}
	list := s.List()
	if len(list) != 1 || list[0].TaskID != "task-12" || list[0].Title != "#12 · Claude Code" {
		t.Fatalf("list = %+v", list)
	}
}

func (s *sink) agentStates() []termsvc.State {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]termsvc.State(nil), s.states...)
}
func TestAgentStartsWaiting(t *testing.T) {
	fakeProgram(t, "fakeagent")
	em := newSink()
	s := service(t, em, waitingOptions())
	info := open(t, s, termsvc.OpenOptions{Input: "fakeagent\r"})
	eventually(t, "waiting state", func() bool {
		for _, e := range em.agentStates() {
			if e.ID == info.ID && e.State == "waiting" {
				return true
			}
		}
		return false
	})
	if len(em.waits()) != 0 {
		t.Fatal("unarmed agent notified")
	}
	s.Write(info.ID, "done\r")
	eventually(t, "shell state", func() bool {
		events := em.agentStates()
		return len(events) > 1 && events[len(events)-1].State == ""
	})
}

// A slow agent prints nothing for longer than Silence after the user's input: that first
// quiet is not the end of a turn and must leave the turn armed for the real one.
func TestSlowStartingAgentStillNotifies(t *testing.T) {
	dir := t.TempDir()
	script := "#!/bin/sh\nsleep 0.6\nfor i in 1 2 3 4 5 6 7 8; do echo line; sleep 0.05; done\nread answer\n"
	if err := os.WriteFile(filepath.Join(dir, "fakeagent"), []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", dir+string(os.PathListSeparator)+os.Getenv("PATH"))
	em := newSink()
	s := service(t, em, waitingOptions())
	info := open(t, s, termsvc.OpenOptions{})
	s.Write(info.ID, "fakeagent\r")
	eventually(t, "terminal:waiting", func() bool { return len(em.waits()) == 1 })
}

func TestWorkingThenWaiting(t *testing.T) {
	fakeProgram(t, "fakeagent")
	em := newSink()
	s := service(t, em, waitingOptions())
	info := open(t, s, termsvc.OpenOptions{})
	s.Write(info.ID, "fakeagent\r")
	eventually(t, "finished turn", func() bool { return len(em.waits()) == 1 })
	states := em.agentStates()
	if len(states) != 2 || states[0].State != "working" || states[1].State != "waiting" {
		t.Fatalf("states = %+v", states)
	}
	time.Sleep(500 * time.Millisecond)
	if len(em.agentStates()) != 2 {
		t.Fatal("state emitted twice")
	}
}

func TestInterruptedTurnEndsWorking(t *testing.T) {
	fakeProgram(t, "fakeagent")
	em := newSink()
	s := service(t, em, waitingOptions())
	info := open(t, s, termsvc.OpenOptions{})
	s.Write(info.ID, "fakeagent\r")
	eventually(t, "working", func() bool {
		for _, e := range em.agentStates() {
			if e.State == "working" {
				return true
			}
		}
		return false
	})
	eventually(t, "last agent output", func() bool { return strings.Count(em.text(info.ID), "line") >= 8 })
	s.Write(info.ID, "x") // short input and echo interrupt a turn without minWork
	eventually(t, "waiting after interruption", func() bool {
		events := em.agentStates()
		return len(events) > 1 && events[len(events)-1].State == "waiting"
	})
	if len(em.waits()) != 0 {
		t.Fatal("interruption emitted a turn-complete notice")
	}
}
func TestShellOutputHasNoState(t *testing.T) {
	fakeProgram(t, "slowprint")
	em := newSink()
	s := service(t, em, waitingOptions())
	info := open(t, s, termsvc.OpenOptions{})
	s.Write(info.ID, "slowprint\r")
	eventually(t, "shell output", func() bool { return strings.Contains(em.text(info.ID), "line") })
	time.Sleep(time.Second)
	if len(em.agentStates()) != 0 {
		t.Fatal("shell output emitted agent state")
	}
}

func TestCallbacksReportStateAndExitCode(t *testing.T) {
	fakeProgram(t, "fakeagent")
	em := newSink()
	s := service(t, em, waitingOptions())
	var mu sync.Mutex
	var states []string
	exits := map[string]int{}
	s.OnState = func(id, state string) { mu.Lock(); states = append(states, id+":"+state); mu.Unlock() }
	s.OnExit = func(id string, code int) { mu.Lock(); exits[id] = code; mu.Unlock() }
	info := open(t, s, termsvc.OpenOptions{})
	s.Write(info.ID, "fakeagent\r")
	eventually(t, "finished turn", func() bool { return len(em.waits()) == 1 })
	mu.Lock()
	got := strings.Join(states, ",")
	mu.Unlock()
	if got != info.ID+":working,"+info.ID+":waiting" {
		t.Fatalf("states = %s", got)
	}
	s.Write(info.ID, "done\r")
	s.Write(info.ID, "exit 4\r")
	eventually(t, "exit callback", func() bool { mu.Lock(); defer mu.Unlock(); _, ok := exits[info.ID]; return ok })
	mu.Lock()
	defer mu.Unlock()
	if exits[info.ID] != 4 {
		t.Fatalf("code = %d", exits[info.ID])
	}
}

func TestOnCloseHearsEveryClose(t *testing.T) {
	em := newSink()
	s := service(t, em, termsvc.Options{})
	var mu sync.Mutex
	var closed []string
	s.OnClose = func(id string) { mu.Lock(); closed = append(closed, id); mu.Unlock() }
	one := open(t, s, termsvc.OpenOptions{})
	s.Close(one.ID)
	eventually(t, "exit", func() bool { _, ok := em.exit(one.ID); return ok })
	wt := t.TempDir()
	two := open(t, s, termsvc.OpenOptions{Worktree: wt})
	s.CloseWorktree(wt)
	three := open(t, s, termsvc.OpenOptions{})
	s.CloseAll()
	mu.Lock()
	defer mu.Unlock()
	if strings.Join(closed, ",") != one.ID+","+two.ID+","+three.ID {
		t.Fatalf("closed = %v", closed)
	}
}

func TestAgentGoneProbesTheForeground(t *testing.T) {
	fakeProgram(t, "fakeagent")
	em := newSink()
	s := service(t, em, waitingOptions())
	if _, err := s.AgentGone("term-unknown"); err == nil {
		t.Fatal("unknown session gave no error")
	}
	info := open(t, s, termsvc.OpenOptions{})
	s.Write(info.ID, "fakeagent\r")
	eventually(t, "finished turn", func() bool { return len(em.waits()) == 1 })
	if gone, err := s.AgentGone(info.ID); err != nil || gone {
		t.Fatalf("while the agent runs: gone=%v err=%v", gone, err)
	}
	s.Write(info.ID, "done\r")
	eventually(t, "agent gone", func() bool { gone, err := s.AgentGone(info.ID); return err == nil && gone })
}
