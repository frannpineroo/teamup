package gitsvc

import (
	"bufio"
	"bytes"
	"context"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"unicode/utf8"
)

// MaxDiffstatEntries is how many files a diffstat keeps (shared/api.md agent.run.update).
const MaxDiffstatEntries = 200

// emptyTree is git's empty tree: the base for a diff in a repository with no commit yet.
const emptyTree = "4b825dc642cb6eb9a060e54bf8d69288fbee4904"

// DiffstatEntry is one changed file of a worktree. A binary file counts 0/0.
type DiffstatEntry struct {
	Path      string `json:"path"`
	Additions int    `json:"additions"`
	Deletions int    `json:"deletions"`
}

// Diffstat is `git diff --numstat HEAD` of the worktree at dir plus its untracked files, each
// counted as all of its lines added. It keeps the first MaxDiffstatEntries files.
func Diffstat(ctx context.Context, dir string) ([]DiffstatEntry, error) {
	s := &Service{root: dir}
	out, stderr, err := s.run(ctx, localTimeout, "diff", "--numstat", "-z", "--no-renames", diffBase(ctx, s))
	if err != nil {
		return nil, gitFailure("diff --numstat", out, stderr, err, nil)
	}
	entries := make([]DiffstatEntry, 0)
	for _, rec := range strings.Split(out, "\x00") {
		if len(entries) == MaxDiffstatEntries {
			return entries, nil
		}
		fields := strings.SplitN(rec, "\t", 3)
		if len(fields) != 3 || fields[2] == "" {
			continue
		}
		add, _ := strconv.Atoi(fields[0]) // "-" for a binary file: 0
		del, _ := strconv.Atoi(fields[1])
		entries = append(entries, DiffstatEntry{Path: fields[2], Additions: add, Deletions: del})
	}
	out, stderr, err = s.run(ctx, localTimeout, "ls-files", "-z", "--others", "--exclude-standard")
	if err != nil {
		return nil, gitFailure("ls-files", out, stderr, err, nil)
	}
	for _, path := range strings.Split(out, "\x00") {
		if path == "" {
			continue
		}
		if len(entries) == MaxDiffstatEntries {
			break
		}
		entries = append(entries, DiffstatEntry{Path: path, Additions: countLines(filepath.Join(dir, path))})
	}
	return entries, nil
}

// Patch is `git diff HEAD` of the worktree at dir, cut to at most maxBytes on a UTF-8
// boundary. Untracked files are not in it.
func Patch(ctx context.Context, dir string, maxBytes int) (string, error) {
	s := &Service{root: dir}
	base := diffBase(ctx, s)
	gitBin, path, err := findGit(ctx)
	if err != nil {
		return "", err
	}
	ctx, cancel := context.WithTimeout(ctx, localTimeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, gitBin, "-C", dir, "diff", "--no-color", "--no-ext-diff", base)
	cmd.Env = gitEnv(ctx, gitBin, path, dir)
	out := &capped{max: maxBytes}
	var stderr bytes.Buffer
	cmd.Stdout, cmd.Stderr = out, &stderr
	if err := cmd.Run(); err != nil {
		if ctx.Err() != nil {
			return "", ctx.Err()
		}
		return "", gitFailure("diff", out.buf.String(), stderr.String(), err, nil)
	}
	b := out.buf.Bytes()
	for len(b) > 0 && !utf8.Valid(b) {
		b = b[:len(b)-1]
	}
	return string(b), nil
}

// diffBase is HEAD, or the empty tree before the first commit.
func diffBase(ctx context.Context, s *Service) string {
	if _, _, err := s.run(ctx, localTimeout, "rev-parse", "--verify", "--quiet", "HEAD"); err != nil {
		return emptyTree
	}
	return "HEAD"
}

// capped keeps the first max bytes written and discards the rest, so git never blocks on
// a full pipe.
type capped struct {
	buf bytes.Buffer
	max int
}

func (c *capped) Write(p []byte) (int, error) {
	if room := c.max - c.buf.Len(); room > 0 {
		c.buf.Write(p[:min(room, len(p))])
	}
	return len(p), nil
}

// countLines counts a text file's lines, a last line without a newline included; a binary
// file (a NUL in its first 8000 bytes) or one that cannot be read counts 0.
func countLines(path string) int {
	f, err := os.Open(path)
	if err != nil {
		return 0
	}
	defer f.Close()
	r := bufio.NewReader(f)
	head, _ := r.Peek(8000)
	if bytes.IndexByte(head, 0) >= 0 {
		return 0
	}
	lines, last := 0, byte('\n')
	buf := make([]byte, 32<<10)
	for {
		n, err := r.Read(buf)
		if n > 0 {
			lines += bytes.Count(buf[:n], []byte{'\n'})
			last = buf[n-1]
		}
		if err == io.EOF {
			break
		}
		if err != nil {
			return lines
		}
	}
	if last != '\n' {
		lines++
	}
	return lines
}
