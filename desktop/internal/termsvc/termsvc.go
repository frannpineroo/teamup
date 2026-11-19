// Package termsvc runs the embedded terminal's sessions: one login shell per tab on a
// pseudo-terminal, with its output batched into Wails events. Sessions are local to this
// device; nothing here talks to the server or logs what goes through the terminal.
package termsvc

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"os"
	"sync"
	"sync/atomic"
	"time"
)

var ErrUnsupported = errors.New("termsvc: terminals are not supported on this platform")

var (
	errNoSession    = errors.New("termsvc: no such session")
	errNoForeground = errors.New("termsvc: the terminal's foreground cannot be read")
)

type Emitter interface{ Emit(name string, data any) }

type Info struct {
	ID     string `json:"id"`
	CLI    string `json:"cli"`
	Title  string `json:"title"`
	Active bool   `json:"active"`
	TaskID string `json:"taskId,omitempty"` // the task the tab was opened for, if any
	// Worktree is the folder of the worktree the tab runs in; empty without a clone.
	Worktree string `json:"worktree,omitempty"`
}

type Data struct {
	ID   string `json:"id"`
	Data []byte `json:"data"` // base64 in JSON
}

type Exit struct {
	ID   string `json:"id"`
	Code int    `json:"code"`
}

type OpenOptions struct {
	CLI, Title string
	TaskID     string
	Worktree   string
	Dir        string
	Input      string // typed into the shell as soon as it starts
	Notice     string // shown before the prompt
	OnExit     func() // called after terminal:exit, on its own goroutine
	Cols, Rows int
	Armed      bool // opened with a prompt: the agent already has work, with no input from the user
}

type Options struct {
	Shell     string
	Flush     time.Duration
	MaxChunk  int
	KillAfter time.Duration
	Silence   time.Duration     // output stops for this long: the agent is waiting
	MinWork   time.Duration     // output after the user's input shorter than this is only echo
	Agents    map[string]string // binary name to display name; only these emit terminal:waiting
}

type Service struct {
	emit Emitter
	opts Options

	// OnState, when set, hears every terminal:state change and OnExit every exit with its
	// code. Set them before the first Open. They run on the terminal's own goroutines, with
	// its locks held, so they must return at once and never call back into Service.
	OnState func(id, state string)
	OnExit  func(id string, code int)
	// OnClose hears every session teamup ends itself (Close, CloseWorktree, CloseAll),
	// before its process is signalled. It may block briefly: the close waits for it.
	OnClose func(id string)

	mu       sync.Mutex
	sessions map[string]*session
}

func New(emit Emitter, opts Options) *Service {
	if opts.Shell == "" {
		opts.Shell = os.Getenv("SHELL")
	}
	if opts.Shell == "" {
		opts.Shell = "/bin/sh"
	}
	if opts.Flush <= 0 {
		opts.Flush = 16 * time.Millisecond
	}
	if opts.MaxChunk <= 0 {
		opts.MaxChunk = 32 << 10
	}
	if opts.KillAfter <= 0 {
		opts.KillAfter = 2 * time.Second
	}
	if opts.Silence <= 0 {
		opts.Silence = 5 * time.Second
	}
	if opts.MinWork <= 0 {
		opts.MinWork = time.Second
	}
	return &Service{emit: emit, opts: opts, sessions: map[string]*session{}}
}

func (s *Service) Open(o OpenOptions) (Info, error) {
	id := newID()
	if o.Notice != "" {
		s.emit.Emit("terminal:data", Data{ID: id, Data: []byte(o.Notice + "\r\n")})
	}
	p, err := start(s.opts.Shell, o.Dir, o.Cols, o.Rows)
	if err != nil {
		return Info{}, err
	}
	sess := &session{info: Info{ID: id, CLI: o.CLI, Title: o.Title, TaskID: o.TaskID, Worktree: o.Worktree}, proc: p, onExit: o.OnExit}
	sess.turn.armed = o.Armed
	s.mu.Lock()
	s.sessions[id] = sess
	s.mu.Unlock()
	go s.pump(sess)
	if o.Input != "" {
		_, _ = p.write([]byte(o.Input))
	}
	return sess.info, nil
}

func (s *Service) get(id string) *session {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.sessions[id]
}

func (s *Service) Write(id, data string) {
	if sess := s.get(id); sess != nil {
		b := []byte(data)
		sess.turnMu.Lock()
		sess.turn.input(b, time.Now())
		sess.turnMu.Unlock()
		_, _ = sess.proc.write(b)
	}
}

func (s *Service) Resize(id string, cols, rows int) {
	if sess := s.get(id); sess != nil && cols > 0 && rows > 0 {
		_ = sess.proc.resize(cols, rows)
	}
}

func (s *Service) Close(id string) {
	if sess := s.get(id); sess != nil {
		if s.OnClose != nil {
			s.OnClose(id)
		}
		sess.proc.terminate(s.opts.KillAfter)
	}
}

// CloseAll ends every session and waits until each shell has exited and its foreground
// program has been given its grace period (or killed), so quitting leaves no orphans.
func (s *Service) CloseAll() {
	s.closeWhere(func(*session) bool { return true })
}

// CloseWorktree does the same for the sessions of one worktree, so nothing is left writing in
// its folder.
func (s *Service) CloseWorktree(path string) {
	s.closeWhere(func(sess *session) bool { return sess.info.Worktree == path })
}

func (s *Service) closeWhere(match func(*session) bool) {
	s.mu.Lock()
	all := make([]*session, 0, len(s.sessions))
	for _, sess := range s.sessions {
		if match(sess) {
			all = append(all, sess)
		}
	}
	s.mu.Unlock()
	var wg sync.WaitGroup
	for _, sess := range all {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if s.OnClose != nil {
				s.OnClose(sess.info.ID)
			}
			sess.proc.terminate(s.opts.KillAfter)
			<-sess.proc.done()
			<-sess.proc.finished()
		}()
	}
	wg.Wait()
}

// AgentGone looks once at the foreground of id's terminal, the way terminal:state does:
// true when no agent holds it. An error means the foreground could not be read, so nothing
// is known.
func (s *Service) AgentGone(id string) (bool, error) {
	sess := s.get(id)
	if sess == nil {
		return false, errNoSession
	}
	processes, err := sess.proc.foregroundProcesses()
	if err != nil {
		return false, err
	}
	_, ok := agentIn(processes, s.opts.Agents)
	return !ok, nil
}

func (s *Service) List() []Info {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]Info, 0, len(s.sessions))
	for _, sess := range s.sessions {
		info := sess.info
		info.Active = sess.proc.busy()
		out = append(out, info)
	}
	return out
}

type session struct {
	info   Info
	proc   *proc
	onExit func()

	turnMu   sync.Mutex
	turn     turn
	state    string
	checking atomic.Bool // a look at the foreground process is under way
}

// checkWaiting emits terminal:waiting if an agent holds the terminal's foreground. It looks
// on its own goroutine, one at a time, so a program ringing the bell cannot slow the output.
// With anything else in the foreground the turn stays armed.
func (s *Service) checkWaiting(sess *session) { s.checkAgent(sess, "waiting", true) }

func (s *Service) checkAgent(sess *session, desired string, notify bool) {
	if len(s.opts.Agents) == 0 || !sess.checking.CompareAndSwap(false, true) {
		return
	}
	sess.turnMu.Lock()
	input := sess.turn.lastInput
	sess.turnMu.Unlock()
	go func() {
		defer sess.checking.Store(false)
		cli, ok := agentIn(sess.proc.foregroundArgs(), s.opts.Agents)
		sess.turnMu.Lock()
		defer sess.turnMu.Unlock()
		if !sess.turn.lastInput.Equal(input) {
			return
		}
		// A quiet with the turn armed, no work yet (only the echo) and no turn under way is an
		// agent still starting: neither its state nor the turn change until it works. After
		// work, the same quiet is an interrupted turn and ends it.
		if desired == "waiting" && ok && !notify && sess.turn.armed && sess.state != "working" {
			return
		}
		next := ""
		if ok {
			next = desired
		}
		if sess.state != next {
			sess.state = next
			s.emit.Emit("terminal:state", State{ID: sess.info.ID, State: next})
			if s.OnState != nil {
				s.OnState(sess.info.ID, next)
			}
		}
		if desired == "waiting" && ok {
			armed := sess.turn.armed
			sess.turn.armed = false
			if armed && notify {
				s.emit.Emit("terminal:waiting", Waiting{ID: sess.info.ID, CLI: cli})
			}
		}
	}()
}

// pump batches the PTY output: a chunk goes out after Flush, or as soon as it reaches
// MaxChunk bytes, whichever comes first. The reader never decodes the bytes, so a UTF-8
// sequence split across two chunks reaches xterm intact.
func (s *Service) pump(sess *session) {
	reads := make(chan []byte, 64)
	go func() {
		defer close(reads)
		buf := make([]byte, s.opts.MaxChunk)
		for {
			n, err := sess.proc.read(buf)
			if n > 0 {
				reads <- append([]byte(nil), buf[:n]...)
			}
			if err != nil {
				return
			}
		}
	}()

	var pending []byte
	timer := time.NewTimer(time.Hour)
	timer.Stop()
	silence := time.NewTimer(time.Hour)
	silence.Stop()
	defer silence.Stop()
	flush := func() {
		for len(pending) > 0 {
			n := min(len(pending), s.opts.MaxChunk)
			s.emit.Emit("terminal:data", Data{ID: sess.info.ID, Data: pending[:n]})
			pending = pending[n:]
		}
		pending = nil
	}
	for {
		select {
		case b, ok := <-reads:
			if !ok {
				flush()
				code := sess.proc.wait()
				s.mu.Lock()
				delete(s.sessions, sess.info.ID)
				s.mu.Unlock()
				s.emit.Emit("terminal:exit", Exit{ID: sess.info.ID, Code: code})
				if s.OnExit != nil {
					s.OnExit(sess.info.ID, code)
				}
				if sess.onExit != nil {
					go sess.onExit()
				}
				return
			}
			sess.turnMu.Lock()
			now := time.Now()
			rang := sess.turn.output(b, now)
			working := sess.turn.beganWork(now, s.opts.MinWork)
			sess.turnMu.Unlock()
			silence.Reset(s.opts.Silence)
			if rang {
				s.checkWaiting(sess)
			} else if working {
				s.checkAgent(sess, "working", false)
			}
			if len(pending) == 0 {
				timer.Reset(s.opts.Flush)
			}
			pending = append(pending, b...)
			if len(pending) >= s.opts.MaxChunk {
				flush()
			}
		case <-timer.C:
			flush()
		case <-silence.C:
			sess.turnMu.Lock()
			now := time.Now()
			quiet := sess.turn.quiet(now, s.opts.Silence)
			notify := sess.turn.silent(now, s.opts.Silence, s.opts.MinWork)
			sess.turnMu.Unlock()
			if quiet {
				s.checkAgent(sess, "waiting", notify)
			}
		}
	}
}

func newID() string {
	b := make([]byte, 8)
	_, _ = rand.Read(b)
	return "term-" + hex.EncodeToString(b)
}
