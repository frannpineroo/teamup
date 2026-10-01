package gitsvc

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"
)

// Cursor is the newest reflog entry of a ref already seen, push or not. Several pushes in
// the same second share a timestamp, so the entry (sha and time) is the cursor, not the
// time alone.
type Cursor struct {
	SHA string
	At  time.Time
}

// Push is one "update by push" entry of a remote-tracking ref's reflog.
type Push struct {
	Ref       string
	Branch    string
	HeadSHA   string
	Commits   int
	Forced    bool
	NewBranch bool
	At        time.Time
}

type reflogEntry struct {
	old, sha string
	at       time.Time
	push     bool
}

const remotePrefix = "refs/remotes/origin/"

// Pushes reads the pushes made from this clone since the given cursors, oldest first per
// ref, and returns the new cursors: one per remote ref, empty for a ref without a reflog.
// With no cursors at all it is the first read of the clone, a baseline that emits nothing.
// Otherwise a ref without a cursor appeared after the baseline and all its pushes count.
func (s *Service) Pushes(ctx context.Context, since map[string]Cursor) ([]Push, map[string]Cursor, error) {
	baseline := len(since) == 0
	out, stderr, err := s.run(ctx, localTimeout, "for-each-ref", "--format=%(refname)", remotePrefix)
	if err != nil {
		return nil, nil, gitFailure("reflog", out, stderr, err, nil)
	}
	// Remote-tracking refs and their reflogs live in the common dir, also from a worktree.
	common, stderr, err := s.run(ctx, localTimeout, "rev-parse", "--git-common-dir")
	if err != nil {
		return nil, nil, gitFailure("reflog", common, stderr, err, nil)
	}
	logDir := strings.TrimSpace(common)
	if !filepath.IsAbs(logDir) {
		logDir = filepath.Join(s.root, logDir)
	}
	logDir = filepath.Join(logDir, "logs")
	next := map[string]Cursor{}
	var all []Push
	for _, ref := range strings.Fields(out) {
		if ref == remotePrefix+"HEAD" {
			continue
		}
		entries, err := reflog(filepath.Join(logDir, filepath.FromSlash(ref)))
		if err != nil {
			return nil, nil, err
		}
		if len(entries) == 0 {
			next[ref] = Cursor{}
			continue
		}
		next[ref] = Cursor{SHA: entries[0].sha, At: entries[0].at}
		if baseline {
			continue
		}
		fresh := newerThan(entries, since[ref])
		for i := len(fresh) - 1; i >= 0; i-- {
			e := fresh[i]
			if !e.push {
				continue
			}
			p := Push{Ref: ref, Branch: strings.TrimPrefix(ref, remotePrefix), HeadSHA: e.sha, At: e.at}
			if strings.Trim(e.old, "0") == "" {
				p.NewBranch = true
			} else if !s.isAncestor(ctx, e.old, e.sha) {
				p.Forced = true
			} else {
				p.Commits = s.countBetween(ctx, e.old, e.sha)
			}
			all = append(all, p)
		}
	}
	return all, next, nil
}

// reflog returns a ref's entries, newest first, read from its reflog file: each line is
// "<old> <new> <who> <unix> <tz>\t<message>", and the old value is what tells a new branch
// or a force push apart. A ref without a reflog has none.
func reflog(path string) ([]reflogEntry, error) {
	body, err := os.ReadFile(path)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var entries []reflogEntry
	for _, line := range strings.Split(string(body), "\n") {
		head, msg, ok := strings.Cut(line, "\t")
		if !ok {
			continue
		}
		f := strings.Fields(head)
		if len(f) < 4 {
			continue
		}
		unix, err := strconv.ParseInt(f[len(f)-2], 10, 64)
		if err != nil {
			continue
		}
		entries = append(entries, reflogEntry{old: f[0], sha: f[1], at: time.Unix(unix, 0).UTC(), push: msg == "update by push"})
	}
	slices.Reverse(entries)
	return entries, nil
}

// newerThan is the entries above the cursor's entry, or, when that entry was pruned, the
// entries after the cursor's time.
func newerThan(entries []reflogEntry, cur Cursor) []reflogEntry {
	for i, e := range entries {
		if e.sha == cur.SHA && e.at.Equal(cur.At) {
			return entries[:i]
		}
	}
	var out []reflogEntry
	for _, e := range entries {
		if e.at.After(cur.At) {
			out = append(out, e)
		}
	}
	return out
}

func (s *Service) isAncestor(ctx context.Context, old, new string) bool {
	_, _, err := s.run(ctx, localTimeout, "merge-base", "--is-ancestor", old, new)
	var ee *exec.ExitError
	if errors.As(err, &ee) {
		return false
	}
	return err == nil
}

func (s *Service) countBetween(ctx context.Context, old, new string) int {
	out, _, err := s.run(ctx, localTimeout, "rev-list", "--count", old+".."+new)
	if err != nil {
		return 0
	}
	n, _ := strconv.Atoi(strings.TrimSpace(out))
	return n
}
