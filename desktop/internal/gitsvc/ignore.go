package gitsvc

import (
	"bufio"
	"os"
	"path/filepath"
	"strings"

	"github.com/go-git/go-billy/v5/osfs"
	"github.com/go-git/go-git/v5/plumbing/format/gitignore"
)

// globalPatterns are the ignore rules git applies beyond the repository: core.excludesfile
// from /etc/gitconfig and ~/.gitconfig or, when the user sets none, git's default
// $XDG_CONFIG_HOME/git/ignore (~/.config/git/ignore). go-git only reads the first two.
// Lowest priority first, as the matcher expects.
func globalPatterns() []gitignore.Pattern {
	root := osfs.New("/")
	var ps []gitignore.Pattern
	if sys, err := gitignore.LoadSystemPatterns(root); err == nil {
		ps = append(ps, sys...)
	}
	if global, err := gitignore.LoadGlobalPatterns(root); err == nil && len(global) > 0 {
		return append(ps, global...)
	}
	return append(ps, readPatternFile(defaultExcludesFile())...)
}

func defaultExcludesFile() string {
	if xdg := os.Getenv("XDG_CONFIG_HOME"); xdg != "" {
		return filepath.Join(xdg, "git", "ignore")
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return ""
	}
	return filepath.Join(home, ".config", "git", "ignore")
}

func readPatternFile(path string) []gitignore.Pattern {
	if path == "" {
		return nil
	}
	f, err := os.Open(path)
	if err != nil {
		return nil
	}
	defer f.Close()
	var ps []gitignore.Pattern
	scanner := bufio.NewScanner(f)
	for scanner.Scan() {
		line := scanner.Text()
		if strings.HasPrefix(line, "#") || strings.TrimSpace(line) == "" {
			continue
		}
		ps = append(ps, gitignore.ParsePattern(line, nil))
	}
	return ps
}
