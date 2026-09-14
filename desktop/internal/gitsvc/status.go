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
	raw, err := wt.Status()
	if err != nil {
		return nil, fmt.Errorf("gitsvc: status: %w", err)
	}

	out := &Status{Staged: []string{}, Unstaged: []string{}, Untracked: []string{}}
	for path, fileStatus := range raw {
		if fileStatus == nil {
			continue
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
	return out, nil
}
