package gitsvc

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"strings"

	"github.com/go-git/go-git/v5"
)

// CloneError carries git's own explanation of a failed clone.
type CloneError struct{ Message string }

func (e *CloneError) Error() string { return "gitsvc: clone failed: " + e.Message }
func (e *CloneError) Unwrap() error { return ErrCloneFailed }

// IsRepo returns the work tree root of the clone that contains path.
func IsRepo(path string) (string, error) {
	abs, err := filepath.Abs(path)
	if err != nil {
		return "", fmt.Errorf("%w: %v", ErrNotRepo, err)
	}
	abs, err = filepath.EvalSymlinks(abs)
	if err != nil {
		return "", fmt.Errorf("%w: %v", ErrNotRepo, err)
	}
	repo, err := git.PlainOpenWithOptions(abs, &git.PlainOpenOptions{DetectDotGit: true})
	if err != nil {
		return "", fmt.Errorf("%w: %v", ErrNotRepo, err)
	}
	wt, err := repo.Worktree()
	if err != nil {
		return "", fmt.Errorf("%w: %v", ErrNotRepo, err)
	}
	root := wt.Filesystem.Root()
	if resolved, err := filepath.EvalSymlinks(root); err == nil {
		root = resolved
	}
	return root, nil
}

// RepoName is the folder a clone of url goes into: the last path segment without .git.
func RepoName(url string) string {
	s := strings.TrimRight(strings.TrimSpace(url), "/")
	s = strings.TrimSuffix(s, ".git")
	if i := strings.LastIndexAny(s, "/:"); i >= 0 {
		s = s[i+1:]
	}
	if s == "." || s == ".." {
		return ""
	}
	return s
}

// Clone runs the system git to clone url into parentDir/<RepoName(url)> and returns that
// path. It never prompts: credentials come from what the user already configured.
func Clone(ctx context.Context, url, parentDir string) (string, error) {
	name := RepoName(url)
	if name == "" {
		return "", ErrInvalidURL
	}
	gitBin, err := exec.LookPath("git")
	if err != nil {
		return "", ErrGitMissing
	}
	dest := filepath.Join(parentDir, name)
	existed := false
	entries, err := os.ReadDir(dest)
	switch {
	case err == nil:
		existed = true
		if len(entries) > 0 {
			return "", fmt.Errorf("%w: %s", ErrDestinationExists, dest)
		}
	case !errors.Is(err, fs.ErrNotExist):
		return "", fmt.Errorf("gitsvc: clone destination: %w", err)
	}

	cmd := exec.CommandContext(ctx, gitBin, "clone", "--", url, dest)
	cmd.Env = cloneEnv(ctx, gitBin)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		if !existed {
			_ = os.RemoveAll(dest)
		}
		if ctx.Err() != nil {
			return "", ctx.Err()
		}
		return "", &CloneError{Message: lastLine(stderr.String(), err)}
	}
	return dest, nil
}

// cloneEnv disables every interactive prompt. SSH runs in batch mode unless the user
// already chose an ssh command, which keeps their setup (and agent) in charge.
func cloneEnv(ctx context.Context, gitBin string) []string {
	env := append(os.Environ(), "GIT_TERMINAL_PROMPT=0")
	if os.Getenv("GIT_SSH_COMMAND") != "" {
		return env
	}
	out, err := exec.CommandContext(ctx, gitBin, "config", "--get", "core.sshCommand").Output()
	if err == nil && strings.TrimSpace(string(out)) != "" {
		return env
	}
	return append(env, "GIT_SSH_COMMAND=ssh -o BatchMode=yes")
}

// lastLine is git's last message line, without its "fatal: " prefix.
func lastLine(stderr string, runErr error) string {
	lines := strings.Split(strings.TrimSpace(stderr), "\n")
	for i := len(lines) - 1; i >= 0; i-- {
		line := strings.TrimSpace(lines[i])
		line = strings.TrimPrefix(line, "fatal: ")
		line = strings.TrimPrefix(line, "ERROR: ")
		if line != "" {
			return line
		}
	}
	return runErr.Error()
}
