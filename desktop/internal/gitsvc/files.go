package gitsvc

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

var maxListFiles = 20_000

// ListFiles lists tracked and untracked paths in this worktree, respecting gitignore.
func (s *Service) ListFiles(ctx context.Context) ([]string, bool, error) {
	out, stderr, err := s.run(ctx, localTimeout, "ls-files", "-z", "--cached", "--others", "--exclude-standard")
	if err != nil {
		return nil, false, gitFailure("ls-files", out, stderr, err, nil)
	}
	files := make([]string, 0)
	seen := make(map[string]bool)
	for _, path := range strings.Split(out, "\x00") {
		if path == "" || seen[path] {
			continue
		}
		seen[path] = true
		if _, err := os.Lstat(filepath.Join(s.root, path)); err != nil {
			if os.IsNotExist(err) {
				continue
			}
			return nil, false, fmt.Errorf("gitsvc: list files: %w", err)
		}
		if len(files) == maxListFiles {
			return files, true, nil
		}
		files = append(files, path)
	}
	return files, false, nil
}
