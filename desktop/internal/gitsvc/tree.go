package gitsvc

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"sort"
	"strings"

	"github.com/go-git/go-billy/v5/osfs"
	"github.com/go-git/go-git/v5/plumbing/format/gitignore"
	"github.com/go-git/go-git/v5/plumbing/object"
)

// Tree returns the nested file tree for ref.
//
// An empty ref (or WorktreeRef) walks the files on disk, which is what the
// Project view wants: it has to show untracked and modified files, not just
// what is committed. Any other ref walks that revision's tree object.
//
// The worktree walk skips .git entirely and honours .gitignore (including
// nested .gitignore files), so a node_modules directory never reaches the UI.
//
// Results are cached per ref and invalidated when the HEAD sha, the index
// mtime or the root directory mtime changes, and in any case after
// Options.CacheTTL.
func (s *Service) Tree(ctx context.Context, ref string) (*FileNode, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	key := ref
	if isWorktreeRef(ref) {
		key = WorktreeRef
	}
	fp := s.fingerprint()
	now := s.opts.Now()

	s.mu.Lock()
	if entry, ok := s.cache[key]; ok && entry.print == fp && now.Sub(entry.builtAt) < s.opts.CacheTTL {
		node := entry.node.clone()
		s.mu.Unlock()
		return node, nil
	}
	s.mu.Unlock()

	var (
		node *FileNode
		err  error
	)
	if isWorktreeRef(ref) {
		node, err = s.worktreeTree(ctx)
	} else {
		node, err = s.commitTree(ctx, ref)
	}
	if err != nil {
		return nil, err
	}

	s.mu.Lock()
	s.cache[key] = treeCacheEntry{node: node, print: fp, builtAt: now}
	s.mu.Unlock()

	return node.clone(), nil
}

func (s *Service) worktreeTree(ctx context.Context) (*FileNode, error) {
	patterns, err := gitignore.ReadPatterns(osfs.New(s.root), nil)
	if err != nil {
		return nil, fmt.Errorf("gitsvc: read gitignore patterns: %w", err)
	}
	matcher := gitignore.NewMatcher(append(globalPatterns(), patterns...))

	root := &FileNode{Name: path.Base(s.root), Path: "", Kind: KindDir}
	if err := s.walk(ctx, matcher, root, nil); err != nil {
		return nil, err
	}
	return root, nil
}

func (s *Service) walk(ctx context.Context, matcher gitignore.Matcher, node *FileNode, parts []string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	dir := s.root
	if node.Path != "" {
		dir = pathJoinOS(s.root, node.Path)
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return fmt.Errorf("gitsvc: read dir %q: %w", node.Path, err)
	}
	for _, entry := range entries {
		name := entry.Name()
		if name == ".git" {
			continue
		}
		childParts := append(append([]string(nil), parts...), name)
		isDir := entry.IsDir()
		// A symlink to a directory is reported as a file: following it could
		// leave the repository, and the UI has nothing useful to do with it.
		if entry.Type()&os.ModeSymlink != 0 {
			isDir = false
		}
		if matcher.Match(childParts, isDir) {
			continue
		}
		childPath := name
		if node.Path != "" {
			childPath = node.Path + "/" + name
		}
		child := &FileNode{Name: name, Path: childPath, Kind: KindFile}
		if isDir {
			child.Kind = KindDir
			child.Children = []*FileNode{}
			if err := s.walk(ctx, matcher, child, childParts); err != nil {
				return err
			}
		}
		node.Children = append(node.Children, child)
	}
	sortNodes(node.Children)
	return nil
}

func (s *Service) commitTree(ctx context.Context, ref string) (*FileNode, error) {
	tree, err := s.resolveTree(ref)
	if err != nil {
		return nil, err
	}
	root := &FileNode{Name: path.Base(s.root), Path: "", Kind: KindDir}
	// Directory nodes are created lazily as entries are seen; go-git's Files
	// iterator yields blobs with full paths in tree order.
	dirs := map[string]*FileNode{"": root}
	walker := object.NewTreeWalker(tree, true, nil)
	defer walker.Close()
	for {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		name, entry, err := walker.Next()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return nil, fmt.Errorf("gitsvc: walk tree %q: %w", ref, err)
		}
		if !entry.Mode.IsFile() {
			// A tree entry: make sure the directory node exists.
			ensureDir(dirs, name)
			continue
		}
		parent := ensureDir(dirs, path.Dir(name))
		parent.Children = append(parent.Children, &FileNode{
			Name: path.Base(name),
			Path: name,
			Kind: KindFile,
		})
	}
	sortTree(root)
	return root, nil
}

// ensureDir creates the node for dir (and its ancestors) if missing.
func ensureDir(dirs map[string]*FileNode, dir string) *FileNode {
	if dir == "." || dir == "/" {
		dir = ""
	}
	if node, ok := dirs[dir]; ok {
		return node
	}
	parent := ensureDir(dirs, path.Dir(dir))
	node := &FileNode{Name: path.Base(dir), Path: dir, Kind: KindDir, Children: []*FileNode{}}
	parent.Children = append(parent.Children, node)
	dirs[dir] = node
	return node
}

func sortTree(node *FileNode) {
	sortNodes(node.Children)
	for _, child := range node.Children {
		if child.Kind == KindDir {
			sortTree(child)
		}
	}
}

// sortNodes puts directories before files and sorts each group case
// insensitively, which is the ordering the sidebar expects.
func sortNodes(nodes []*FileNode) {
	sort.SliceStable(nodes, func(i, j int) bool {
		a, b := nodes[i], nodes[j]
		if (a.Kind == KindDir) != (b.Kind == KindDir) {
			return a.Kind == KindDir
		}
		la, lb := strings.ToLower(a.Name), strings.ToLower(b.Name)
		if la != lb {
			return la < lb
		}
		return a.Name < b.Name
	})
}

func sortBranches(branches []Branch) {
	sort.SliceStable(branches, func(i, j int) bool { return branches[i].Name < branches[j].Name })
}
