//go:build !windows

package termsvc

import (
	"errors"
	"os"
	"os/exec"
	"sync"
	"syscall"
	"time"

	"github.com/creack/pty"
	"golang.org/x/sys/unix"
)

func (s *Service) Supported() bool { return true }

type proc struct {
	cmd  *exec.Cmd
	tty  *os.File
	once sync.Once
	exit chan struct{}
	code int
}

func start(shell, dir string, cols, rows int) (*proc, error) {
	cmd := exec.Command(shell, "-l")
	cmd.Dir = dir
	// PWD keeps the path as given (e.g. /var/... on macOS, not /private/var/...).
	cmd.Env = append(os.Environ(), "TERM=xterm-256color", "COLORTERM=truecolor", "PWD="+dir)
	tty, err := pty.StartWithSize(cmd, &pty.Winsize{Cols: uint16(cols), Rows: uint16(rows)})
	if err != nil {
		return nil, err
	}
	p := &proc{cmd: cmd, tty: tty, exit: make(chan struct{})}
	go func() {
		err := cmd.Wait()
		p.code = exitCode(err)
		close(p.exit)
	}()
	return p, nil
}

func exitCode(err error) int {
	var ee *exec.ExitError
	if errors.As(err, &ee) {
		return ee.ExitCode()
	}
	if err != nil {
		return -1
	}
	return 0
}

func (p *proc) read(b []byte) (int, error)  { return p.tty.Read(b) }
func (p *proc) write(b []byte) (int, error) { return p.tty.Write(b) }

func (p *proc) resize(cols, rows int) error {
	return pty.Setsize(p.tty, &pty.Winsize{Cols: uint16(cols), Rows: uint16(rows)})
}

func (p *proc) done() <-chan struct{} { return p.exit }

// wait returns the shell's exit code once it has been reaped, then releases the PTY.
func (p *proc) wait() int {
	<-p.exit
	_ = p.tty.Close()
	return p.code
}

// foreground returns the terminal's foreground process group. It goes through the raw
// conn rather than tty.Fd(): Fd would race with wait closing the PTY (and switch it to
// blocking mode), while Control holds the descriptor open and fails once it is closed.
func (p *proc) foreground() (int, bool) {
	rc, err := p.tty.SyscallConn()
	if err != nil {
		return 0, false
	}
	pgrp, ioErr := 0, error(nil)
	if err := rc.Control(func(fd uintptr) { pgrp, ioErr = unix.IoctlGetInt(int(fd), unix.TIOCGPGRP) }); err != nil || ioErr != nil {
		return 0, false
	}
	return pgrp, true
}

// busy reports whether a program other than the shell owns the terminal's foreground.
func (p *proc) busy() bool {
	pgrp, ok := p.foreground()
	return ok && pgrp != p.cmd.Process.Pid
}

// terminate hangs up the shell's session: SIGHUP to the shell and to the foreground job
// (job control puts it in its own group), then SIGKILL to both after killAfter.
func (p *proc) terminate(killAfter time.Duration) {
	p.once.Do(func() {
		shell := p.cmd.Process.Pid
		fg, ok := p.foreground()
		groups := []int{shell}
		if ok && fg > 0 && fg != shell {
			groups = append(groups, fg)
		}
		for _, g := range groups {
			_ = syscall.Kill(-g, syscall.SIGHUP)
		}
		go func() {
			select {
			case <-p.exit:
			case <-time.After(killAfter):
			}
			// The foreground job may outlive the shell; always make sure it is gone.
			for _, g := range groups {
				_ = syscall.Kill(-g, syscall.SIGKILL)
			}
		}()
	})
}
