package gitsvc

import (
	"errors"
	"os"
	"path/filepath"
	"strings"

	"github.com/go-git/go-billy/v5"
	"github.com/go-git/go-billy/v5/osfs"
	"github.com/go-git/go-git/v5"
	"github.com/go-git/go-git/v5/config"
	"github.com/go-git/go-git/v5/plumbing/cache"
	"github.com/go-git/go-git/v5/storage/filesystem"
	"github.com/go-git/go-git/v5/storage/filesystem/dotgit"
)

// openRepo opens the clone that contains path. go-git refuses repositories with
// extensions.worktreeConfig, which git sets on a clone once its worktrees use per-worktree
// config (go-git compares the lowercased key against "worktreeConfig"). That extension only
// tells git to also read config.worktree; go-git never reads it, so such a clone is opened
// with the extension hidden. Any other extension still refuses to open.
func openRepo(path string) (*git.Repository, error) {
	// Without EnableDotGitCommonDir a linked worktree opens with no error and no refs.
	repo, err := git.PlainOpenWithOptions(path, &git.PlainOpenOptions{DetectDotGit: true, EnableDotGitCommonDir: true})
	if !errors.Is(err, git.ErrUnsupportedExtensionRepositoryFormatVersion) && !errors.Is(err, git.ErrUnknownExtension) {
		return repo, err
	}
	root, ok := findDotGitDir(path)
	if !ok {
		return nil, err
	}
	dotgitFS, ok := dotGitFilesystem(root)
	if !ok {
		return nil, err
	}
	st := &worktreeConfigStorage{filesystem.NewStorage(dotgitFS, cache.NewObjectLRUDefault())}
	return git.Open(st, osfs.New(root))
}

// dotGitFilesystem is root's git folder: .git, or for a linked worktree its private folder
// on top of the clone's common one.
func dotGitFilesystem(root string) (billy.Filesystem, bool) {
	private, linked := linkedGitDir(root)
	if !linked {
		return osfs.New(filepath.Join(root, git.GitDirName)), true
	}
	body, err := os.ReadFile(filepath.Join(private, "commondir"))
	if err != nil {
		return nil, false
	}
	common := strings.TrimSpace(string(body))
	if !filepath.IsAbs(common) {
		common = filepath.Join(private, common)
	}
	return dotgit.NewRepositoryFilesystem(osfs.New(private), osfs.New(common)), true
}

// findDotGitDir walks up from path to the first folder holding a .git directory, or a .git
// file (a linked worktree).
func findDotGitDir(path string) (string, bool) {
	dir, err := filepath.Abs(path)
	if err != nil {
		return "", false
	}
	for {
		if _, err := os.Stat(filepath.Join(dir, git.GitDirName)); err == nil {
			return dir, true
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			return "", false
		}
		dir = parent
	}
}

// worktreeConfigStorage hides extensions.worktreeConfig from go-git and never writes the
// config back, so the clone's real config is left as git wrote it.
type worktreeConfigStorage struct{ *filesystem.Storage }

func (s *worktreeConfigStorage) Config() (*config.Config, error) {
	cfg, err := s.Storage.Config()
	if err != nil || cfg.Raw == nil || !cfg.Raw.HasSection("extensions") {
		return cfg, err
	}
	ext := cfg.Raw.Section("extensions")
	for _, opt := range ext.Options {
		if strings.EqualFold(opt.Key, "worktreeConfig") {
			ext.RemoveOption(opt.Key)
			break
		}
	}
	if len(ext.Options) == 0 {
		cfg.Raw.RemoveSection("extensions")
	}
	return cfg, nil
}

func (s *worktreeConfigStorage) SetConfig(*config.Config) error {
	return errors.New("gitsvc: config is read-only in a clone with extensions.worktreeConfig")
}
