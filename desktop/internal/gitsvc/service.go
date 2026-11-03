package gitsvc

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/go-git/go-git/v5"
	"github.com/go-git/go-git/v5/plumbing"
	"github.com/go-git/go-git/v5/plumbing/object"
)

// Sentinel errors. Callers (the bridge) map these onto the api.md error codes.
var (
	// ErrPathOutsideRepo is returned for any path argument that does not resolve
	// inside the repository root, including "..", absolute paths and symlinks
	// that point out of the tree.
	ErrPathOutsideRepo = errors.New("gitsvc: path resolves outside the repository")
	// ErrNotFound is returned when a path or ref does not exist.
	ErrNotFound = errors.New("gitsvc: not found")
	// ErrBinaryFile is returned when a diff is requested for a non-text blob.
	ErrBinaryFile = errors.New("gitsvc: binary file")
	// ErrNotDirectory is returned when a tree is requested for a file path.
	ErrNotDirectory = errors.New("gitsvc: not a directory")
	// ErrNotRepo is returned when a folder is not inside a git work tree.
	ErrNotRepo = errors.New("gitsvc: not a git repository")
	// ErrInvalidURL is returned when no folder name can be derived from a clone URL.
	ErrInvalidURL = errors.New("gitsvc: invalid repository url")
	// ErrDestinationExists is returned when the clone destination exists and is not empty.
	ErrDestinationExists = errors.New("gitsvc: destination exists and is not empty")
	// ErrGitMissing is returned when no git executable is on PATH.
	ErrGitMissing = errors.New("gitsvc: git is not installed")
	// ErrCloneFailed wraps a failed git clone; see CloneError for git's message.
	ErrCloneFailed = errors.New("gitsvc: clone failed")
)

// WorktreeRef is the pseudo-ref meaning "the files on disk right now" rather
// than any committed revision. An empty ref means the same thing.
const WorktreeRef = "WORKTREE"

// Defaults for Options.
const (
	DefaultMaxFileBytes = 1 << 20 // 1 MiB
	DefaultCacheTTL     = 2 * time.Second
	DefaultContextLines = 3
	// defaultMaxDiffEdits bounds the Myers search. Beyond this the diff is
	// reported coarsely (whole-file delete + insert) rather than spending
	// quadratic memory on a file nobody is going to read line by line.
	defaultMaxDiffEdits = 4000
)

// Options configures a Service. The zero value is valid and uses the defaults.
type Options struct {
	// MaxFileBytes caps FileContent and diff inputs.
	MaxFileBytes int64
	// CacheTTL bounds how long a cached tree may be served without
	// re-fingerprinting the repository. See Tree for the invalidation rules.
	CacheTTL time.Duration
	// ContextLines is the number of unchanged lines kept around each change in
	// Diff. Negative means "keep the whole file".
	ContextLines int
	Logger       *slog.Logger
	// Now is injectable for tests.
	Now func() time.Time
}

func (o Options) withDefaults() Options {
	if o.MaxFileBytes <= 0 {
		o.MaxFileBytes = DefaultMaxFileBytes
	}
	if o.CacheTTL == 0 {
		o.CacheTTL = DefaultCacheTTL
	}
	if o.ContextLines == 0 {
		o.ContextLines = DefaultContextLines
	}
	if o.Logger == nil {
		o.Logger = slog.New(slog.DiscardHandler)
	}
	if o.Now == nil {
		o.Now = time.Now
	}
	return o
}

// Service reads a single local clone. It is safe for concurrent use.
type Service struct {
	root string // absolute, symlink-resolved repository root
	repo *git.Repository
	opts Options

	mu    sync.Mutex
	cache map[string]treeCacheEntry

	// wmu serialises the system-git writes on this clone (see write.go).
	wmu sync.Mutex
}

type treeCacheEntry struct {
	node    *FileNode
	print   repoFingerprint
	builtAt time.Time
}

type repoFingerprint struct {
	head     string
	indexMod time.Time
	rootMod  time.Time
}

// Open opens the clone at path. path may be any directory inside a work tree;
// the repository root is discovered and every later path argument is resolved
// relative to it.
func Open(ctx context.Context, path string, opts Options) (*Service, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if path == "" {
		return nil, fmt.Errorf("gitsvc: open: %w", errors.New("empty path"))
	}
	abs, err := filepath.Abs(path)
	if err != nil {
		return nil, fmt.Errorf("gitsvc: resolve %q: %w", path, err)
	}
	// Resolve symlinks once, up front, so the containment check in resolve is
	// comparing like with like (on macOS /tmp is a symlink to /private/tmp).
	if resolved, err := filepath.EvalSymlinks(abs); err == nil {
		abs = resolved
	}
	repo, err := openRepo(abs)
	if err != nil {
		return nil, fmt.Errorf("gitsvc: open repository at %q: %w", abs, err)
	}
	wt, err := repo.Worktree()
	if err != nil {
		return nil, fmt.Errorf("gitsvc: worktree: %w", err)
	}
	root := wt.Filesystem.Root()
	if resolved, err := filepath.EvalSymlinks(root); err == nil {
		root = resolved
	}
	return &Service{
		root:  root,
		repo:  repo,
		opts:  opts.withDefaults(),
		cache: make(map[string]treeCacheEntry),
	}, nil
}

// Root is the absolute repository root.
func (s *Service) Root() string { return s.root }

// resolve validates a caller-supplied repo-relative path and returns the
// absolute on-disk path plus the normalised slash-separated repo path.
//
// This is the single choke point for path traversal. Every exported method that
// accepts a path goes through it.
func (s *Service) resolve(rel string) (abs, clean string, err error) {
	if rel == "" {
		return s.root, "", nil
	}
	// Normalise Windows separators so a caller cannot smuggle "..\\.." through.
	rel = strings.ReplaceAll(rel, "\\", "/")
	if strings.ContainsRune(rel, 0) {
		return "", "", fmt.Errorf("%w: %q", ErrPathOutsideRepo, rel)
	}
	if filepath.IsAbs(rel) || strings.HasPrefix(rel, "/") {
		return "", "", fmt.Errorf("%w: %q is absolute", ErrPathOutsideRepo, rel)
	}
	clean = filepath.ToSlash(filepath.Clean(rel))
	if clean == "." {
		return s.root, "", nil
	}
	for _, part := range strings.Split(clean, "/") {
		if part == ".." {
			return "", "", fmt.Errorf("%w: %q escapes the root", ErrPathOutsideRepo, rel)
		}
		if part == ".git" {
			return "", "", fmt.Errorf("%w: %q reaches into .git", ErrPathOutsideRepo, rel)
		}
	}
	abs = filepath.Join(s.root, filepath.FromSlash(clean))
	if !s.contains(abs) {
		return "", "", fmt.Errorf("%w: %q", ErrPathOutsideRepo, rel)
	}
	// A path that exists but is (or is reached through) a symlink out of the
	// tree is rejected too; Clean cannot see that.
	if resolved, rerr := filepath.EvalSymlinks(abs); rerr == nil && !s.contains(resolved) {
		return "", "", fmt.Errorf("%w: %q is a symlink out of the tree", ErrPathOutsideRepo, rel)
	}
	return abs, clean, nil
}

func (s *Service) contains(abs string) bool {
	if abs == s.root {
		return true
	}
	return strings.HasPrefix(abs, s.root+string(os.PathSeparator))
}

// Head returns the commit sha HEAD points at. review_decisions pins a decision
// to a revision, so this is what the bridge sends with review.decide ops.
func (s *Service) Head(ctx context.Context) (string, error) {
	if err := ctx.Err(); err != nil {
		return "", err
	}
	ref, err := s.repo.Head()
	if err != nil {
		return "", fmt.Errorf("gitsvc: head: %w", err)
	}
	return ref.Hash().String(), nil
}

// CurrentBranch returns the checked-out branch's short name, or the short sha
// when HEAD is detached.
func (s *Service) CurrentBranch(ctx context.Context) (string, error) {
	if err := ctx.Err(); err != nil {
		return "", err
	}
	ref, err := s.repo.Head()
	if err != nil {
		return "", fmt.Errorf("gitsvc: head: %w", err)
	}
	if ref.Name().IsBranch() {
		return ref.Name().Short(), nil
	}
	return shortHash(ref.Hash().String()), nil
}

// Branches lists local branches, marking the checked-out one.
func (s *Service) Branches(ctx context.Context) ([]Branch, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	current := ""
	if head, err := s.repo.Head(); err == nil && head.Name().IsBranch() {
		current = head.Name().Short()
	}
	iter, err := s.repo.Branches()
	if err != nil {
		return nil, fmt.Errorf("gitsvc: branches: %w", err)
	}
	defer iter.Close()

	out := make([]Branch, 0, 8)
	err = iter.ForEach(func(ref *plumbing.Reference) error {
		name := ref.Name().Short()
		out = append(out, Branch{Name: name, Hash: ref.Hash().String(), Current: name == current})
		return nil
	})
	if err != nil {
		return nil, fmt.Errorf("gitsvc: iterate branches: %w", err)
	}
	sortBranches(out)
	return out, nil
}

// Log returns up to limit commits touching path, most recent first. An empty
// path returns the unfiltered log.
func (s *Service) Log(ctx context.Context, path string, limit int) ([]Commit, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if limit <= 0 {
		limit = 20
	}
	_, clean, err := s.resolve(path)
	if err != nil {
		return nil, err
	}
	head, err := s.repo.Head()
	if err != nil {
		return nil, fmt.Errorf("gitsvc: head: %w", err)
	}
	opts := &git.LogOptions{From: head.Hash(), Order: git.LogOrderCommitterTime}
	if clean != "" {
		want := clean
		opts.PathFilter = func(p string) bool { return p == want }
	}
	iter, err := s.repo.Log(opts)
	if err != nil {
		return nil, fmt.Errorf("gitsvc: log: %w", err)
	}
	defer iter.Close()

	out := make([]Commit, 0, limit)
	err = iter.ForEach(func(c *object.Commit) error {
		if err := ctx.Err(); err != nil {
			return err
		}
		out = append(out, Commit{
			Hash:        c.Hash.String(),
			ShortHash:   shortHash(c.Hash.String()),
			Message:     strings.TrimRight(c.Message, "\n"),
			AuthorName:  c.Author.Name,
			AuthorEmail: c.Author.Email,
			At:          c.Author.When.UTC(),
		})
		if len(out) >= limit {
			return storerStop
		}
		return nil
	})
	if err != nil && !errors.Is(err, storerStop) {
		return nil, fmt.Errorf("gitsvc: iterate log: %w", err)
	}
	return out, nil
}

// storerStop is the sentinel used to break out of a go-git ForEach early.
var storerStop = errors.New("stop")

// InvalidateCache drops every cached tree. The bridge calls this after any
// operation it knows mutates the worktree.
func (s *Service) InvalidateCache() {
	s.mu.Lock()
	s.cache = make(map[string]treeCacheEntry)
	s.mu.Unlock()
}

// fingerprint is the cheap change detector behind the tree cache: the HEAD sha
// plus the mtimes of the index and the root directory. It cannot see a write to
// an already-tracked file that leaves the index untouched, which is why entries
// also expire after Options.CacheTTL.
func (s *Service) fingerprint() repoFingerprint {
	var fp repoFingerprint
	if ref, err := s.repo.Head(); err == nil {
		fp.head = ref.Hash().String()
	}
	index := filepath.Join(s.root, ".git", "index")
	if private, linked := linkedGitDir(s.root); linked {
		index = filepath.Join(private, "index")
	}
	if st, err := os.Stat(index); err == nil {
		fp.indexMod = st.ModTime()
	}
	if st, err := os.Stat(s.root); err == nil {
		fp.rootMod = st.ModTime()
	}
	return fp
}

func shortHash(h string) string {
	if len(h) > 7 {
		return h[:7]
	}
	return h
}

// resolveTree resolves a ref to its root tree object.
func (s *Service) resolveTree(ref string) (*object.Tree, error) {
	hash, err := s.repo.ResolveRevision(plumbing.Revision(ref))
	if err != nil {
		return nil, fmt.Errorf("gitsvc: resolve %q: %w", ref, errors.Join(ErrNotFound, err))
	}
	commit, err := s.repo.CommitObject(*hash)
	if err != nil {
		return nil, fmt.Errorf("gitsvc: commit %s: %w", hash, err)
	}
	tree, err := commit.Tree()
	if err != nil {
		return nil, fmt.Errorf("gitsvc: tree of %s: %w", hash, err)
	}
	return tree, nil
}

func isWorktreeRef(ref string) bool {
	return ref == "" || ref == WorktreeRef
}
