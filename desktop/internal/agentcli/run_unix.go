//go:build !windows

package agentcli

import (
	"bufio"
	"bytes"
	"context"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"
)

// run asks the shell for each catalog binary and returns the ones it resolved to an
// absolute path. Lines without the marker (motd, rc file noise) are ignored.
func (d *Detector) run(ctx context.Context) (map[string]bool, error) {
	var names []string
	for _, c := range Catalog {
		names = append(names, c.Binary)
	}
	script := "for b in " + strings.Join(names, " ") +
		`; do p=$(command -v "$b" 2>/dev/null) && printf '` + marker + `\t%s\t%s\n' "$b" "$p"; done`
	args := []string{"-lic", script}
	if d.Args != nil {
		args = d.Args(script)
	}
	timeout := d.Timeout
	if timeout <= 0 {
		timeout = 5 * time.Second
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	cmd := exec.CommandContext(ctx, shellPath(d.Shell), args...)
	var out bytes.Buffer
	cmd.Stdout = &out
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	// An interactive shell may spawn children; kill the whole group on timeout.
	cmd.Cancel = func() error { return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL) }
	cmd.WaitDelay = time.Second
	runErr := cmd.Run()

	found := map[string]bool{}
	sc := bufio.NewScanner(&out)
	for sc.Scan() {
		parts := strings.Split(sc.Text(), "\t")
		if len(parts) == 3 && parts[0] == marker && filepath.IsAbs(parts[2]) {
			found[parts[1]] = true
		}
	}
	// A shell whose rc file exits non-zero still answered; only no answer at all is a failure.
	if runErr != nil && (ctx.Err() != nil || cmd.ProcessState == nil) {
		return nil, runErr
	}
	return found, nil
}
