//go:build !windows

package termsvc

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/creack/pty"
	"golang.org/x/sys/unix"
)

// drainAfterExit is how long the reader keeps going once the shell has exited. A
// background job may still hold the terminal open (bash does not hang it up on exit, and
// Linux does not revoke the terminal), so the read would otherwise never end.
const drainAfterExit = 250 * time.Millisecond

func (s *Service) Supported() bool { return true }

type proc struct {
	cmd     *exec.Cmd
	tty     *os.File
	once    sync.Once
	exit    chan struct{}
	settled chan struct{} // closed once terminate has finished with every process group
	code    int
}

func start(shell, dir string, cols, rows int) (*proc, error) {
	master, err := openMaster(cols, rows)
	if err != nil {
		return nil, err
	}
	cmd := exec.Command(shell, "-l")
	cmd.Dir = dir
	// PWD keeps the path as given (e.g. /var/... on macOS, not /private/var/...).
	cmd.Env = append(os.Environ(), "TERM=xterm-256color", "COLORTERM=truecolor", "PWD="+dir)
	cmd.Stdin, cmd.Stdout, cmd.Stderr = master.slave, master.slave, master.slave
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true, Setctty: true}
	err = cmd.Start()
	_ = master.slave.Close() // the child has its own copy
	if err != nil {
		_ = master.tty.Close()
		return nil, err
	}
	p := &proc{cmd: cmd, tty: master.tty, exit: make(chan struct{}), settled: make(chan struct{})}
	go func() {
		err := cmd.Wait()
		p.code = exitCode(err)
		close(p.exit)
		_ = p.tty.SetReadDeadline(time.Now().Add(drainAfterExit))
	}()
	return p, nil
}

type masterPair struct{ tty, slave *os.File }

// openMaster opens a PTY and returns its master in non-blocking mode, so it is served by
// Go's poller: reads honour deadlines and Close interrupts them. creack/pty hands back a
// blocking file (and its Setsize calls Fd, which forces blocking mode), so the size is set
// first and the master is re-wrapped from a non-blocking duplicate.
func openMaster(cols, rows int) (masterPair, error) {
	ptmx, slave, err := pty.Open()
	if err != nil {
		return masterPair{}, err
	}
	fail := func(err error) (masterPair, error) {
		_ = ptmx.Close()
		_ = slave.Close()
		return masterPair{}, err
	}
	if err := pty.Setsize(ptmx, &pty.Winsize{Cols: uint16(cols), Rows: uint16(rows)}); err != nil {
		return fail(err)
	}
	fd, err := unix.Dup(int(ptmx.Fd()))
	if err != nil {
		return fail(err)
	}
	_ = ptmx.Close()
	unix.CloseOnExec(fd)
	if err := unix.SetNonblock(fd, true); err != nil {
		_ = unix.Close(fd)
		_ = slave.Close()
		return masterPair{}, err
	}
	return masterPair{tty: os.NewFile(uintptr(fd), "/dev/ptmx"), slave: slave}, nil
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

// control runs an ioctl on the master without tty.Fd(), which would switch it back to
// blocking mode and race with wait closing it.
func (p *proc) control(f func(fd int) error) error {
	rc, err := p.tty.SyscallConn()
	if err != nil {
		return err
	}
	var ioErr error
	if err := rc.Control(func(fd uintptr) { ioErr = f(int(fd)) }); err != nil {
		return err
	}
	return ioErr
}

func (p *proc) resize(cols, rows int) error {
	return p.control(func(fd int) error {
		return unix.IoctlSetWinsize(fd, unix.TIOCSWINSZ, &unix.Winsize{Col: uint16(cols), Row: uint16(rows)})
	})
}

func (p *proc) done() <-chan struct{} { return p.exit }

func (p *proc) finished() <-chan struct{} { return p.settled }

// wait returns the shell's exit code once it has been reaped, then releases the PTY.
func (p *proc) wait() int {
	<-p.exit
	_ = p.tty.Close()
	return p.code
}

// foreground returns the terminal's foreground process group.
func (p *proc) foreground() (int, bool) {
	pgrp := 0
	err := p.control(func(fd int) (err error) {
		pgrp, err = unix.IoctlGetInt(fd, unix.TIOCGPGRP)
		return err
	})
	return pgrp, err == nil
}

// busy reports whether a program other than the shell owns the terminal's foreground.
func (p *proc) busy() bool {
	pgrp, ok := p.foreground()
	return ok && pgrp != p.cmd.Process.Pid
}

// foregroundArgs returns the argv of each process in the foreground process group; nil
// when it cannot be read.
func (p *proc) foregroundArgs() [][]string {
	processes, _ := p.foregroundProcesses()
	return processes
}

// foregroundProcesses is foregroundArgs that says when the foreground could not be read.
func (p *proc) foregroundProcesses() ([][]string, error) {
	pgrp, ok := p.foreground()
	if !ok {
		return nil, errNoForeground
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, "ps", "-A", "-o", "pgid=", "-o", "args=").Output()
	if err != nil {
		return nil, err
	}
	group := strconv.Itoa(pgrp)
	var processes [][]string
	for _, line := range strings.Split(string(out), "\n") {
		if fields := strings.Fields(line); len(fields) > 1 && fields[0] == group {
			processes = append(processes, fields[1:])
		}
	}
	return processes, nil
}

// terminate hangs up the shell's session: SIGHUP to the shell and to the foreground job
// (job control puts it in its own group). Each group that is still alive after killAfter
// gets SIGKILL; the foreground job keeps its full grace period even when the shell exits
// right away, so an agent can finish writing its session on hangup.
func (p *proc) terminate(killAfter time.Duration) {
	p.once.Do(func() {
		shell := p.cmd.Process.Pid
		fg, ok := p.foreground()
		hasFg := ok && fg > 0 && fg != shell
		_ = syscall.Kill(-shell, syscall.SIGHUP)
		if hasFg {
			_ = syscall.Kill(-fg, syscall.SIGHUP)
		}
		go func() {
			defer close(p.settled)
			deadline := time.Now().Add(killAfter)
			select {
			case <-p.exit:
			case <-time.After(killAfter):
				_ = syscall.Kill(-shell, syscall.SIGKILL)
			}
			if !hasFg {
				return
			}
			for time.Now().Before(deadline) && syscall.Kill(-fg, 0) == nil {
				time.Sleep(50 * time.Millisecond)
			}
			_ = syscall.Kill(-fg, syscall.SIGKILL)
		}()
	})
}
