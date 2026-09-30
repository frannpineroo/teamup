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
	"slices"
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
	gitBin, path, err := findGit(ctx)
	if err != nil {
		return "", err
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
	cmd.Env = gitEnv(ctx, gitBin, path, "")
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

// gitSearchDirs are where git and its helpers (git-lfs) usually live on macOS. An app
// opened from Finder or the Dock gets PATH=/usr/bin:/bin:/usr/sbin:/sbin, without them.
var gitSearchDirs = []string{"/opt/homebrew/bin", "/usr/local/bin"}

// findGit returns a git that actually runs and the PATH to run it with (the process PATH
// plus gitSearchDirs). macOS ships /usr/bin/git as a stub that fails until the Command
// Line Tools are installed; that counts as missing.
func findGit(ctx context.Context) (string, string, error) {
	dirs := filepath.SplitList(os.Getenv("PATH"))
	for _, d := range gitSearchDirs {
		if !slices.Contains(dirs, d) {
			dirs = append(dirs, d)
		}
	}
	path := strings.Join(dirs, string(os.PathListSeparator))
	for _, dir := range dirs {
		if dir == "" {
			continue
		}
		candidate := filepath.Join(dir, "git")
		info, err := os.Stat(candidate)
		if err != nil || info.IsDir() || info.Mode()&0o111 == 0 {
			continue
		}
		check := exec.CommandContext(ctx, candidate, "--version")
		check.Env = withPath(os.Environ(), path)
		if check.Run() == nil {
			return candidate, path, nil
		}
	}
	return "", "", ErrGitMissing
}

func withPath(env []string, path string) []string {
	out := make([]string, 0, len(env)+1)
	for _, kv := range env {
		if !strings.HasPrefix(kv, "PATH=") {
			out = append(out, kv)
		}
	}
	return append(out, "PATH="+path)
}

// gitEnv disables every interactive prompt. SSH runs in batch mode unless the user
// already chose an ssh command, which keeps their setup (and agent) in charge. dir, when
// set, is the clone whose own config (and includeIf includes) may choose that command.
func gitEnv(ctx context.Context, gitBin, path, dir string) []string {
	env := append(withPath(os.Environ(), path), "GIT_TERMINAL_PROMPT=0")
	if os.Getenv("GIT_SSH_COMMAND") != "" {
		return env
	}
	args := []string{"config", "--get", "core.sshCommand"}
	if dir != "" {
		args = append([]string{"-C", dir}, args...)
	}
	config := exec.CommandContext(ctx, gitBin, args...)
	config.Env = env
	out, err := config.Output()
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
