package gitsvc

import (
	"context"
	"fmt"
	"sort"

	"github.com/go-git/go-git/v5"
)

// Status reports the working tree state, split into staged, unstaged and
// untracked paths. A path modified both in the index and on disk appears in
// both staged and unstaged, which is what git itself reports.
func (s *Service) Status(ctx context.Context) (*Status, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	wt, err := s.repo.Worktree()
	if err != nil {
		return nil, fmt.Errorf("gitsvc: worktree: %w", err)
	}
	wt.Excludes = append(wt.Excludes, globalPatterns()...)
	raw, err := wt.Status()
	if err != nil {
		return nil, fmt.Errorf("gitsvc: status: %w", err)
	}

	out := &Status{Staged: []string{}, Unstaged: []string{}, Untracked: []string{}, Changes: []Change{}}
	for path, fileStatus := range raw {
		if fileStatus == nil {
			continue
		}
		if kind := changeKind(fileStatus); kind != "" {
			out.Changes = append(out.Changes, Change{Path: path, Kind: kind})
		}
		if fileStatus.Worktree == git.Untracked {
			out.Untracked = append(out.Untracked, path)
			continue
		}
		if fileStatus.Staging != git.Unmodified && fileStatus.Staging != git.Untracked {
			out.Staged = append(out.Staged, path)
		}
		if fileStatus.Worktree != git.Unmodified {
			out.Unstaged = append(out.Unstaged, path)
		}
	}
	sort.Strings(out.Staged)
	sort.Strings(out.Unstaged)
	sort.Strings(out.Untracked)
	sort.Slice(out.Changes, func(i, j int) bool { return out.Changes[i].Path < out.Changes[j].Path })
	return out, nil
}

// changeKind compares a path with HEAD: new in the index or untracked is added, removed
// from the index or the disk is deleted, anything else that differs is modified.
func changeKind(fs *git.FileStatus) string {
	switch {
	case fs.Worktree == git.Untracked || fs.Staging == git.Added:
		return ChangeAdded
	case fs.Staging == git.Deleted || fs.Worktree == git.Deleted:
		return ChangeDeleted
	case fs.Staging != git.Unmodified || fs.Worktree != git.Unmodified:
		return ChangeModified
	}
	return ""
}
