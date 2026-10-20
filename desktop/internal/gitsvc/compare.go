package gitsvc

import (
	"context"
	"errors"
	"sort"
	"strconv"
	"strings"
)

var (
	ErrBranchNotPushed = errors.New("gitsvc: the branch is not on origin")
	ErrUnknownRef      = errors.New("gitsvc: the base branch is not on origin")
)

// PrFile is one file a pull request changes. Additions and Deletions are nil for binary
// files.
type PrFile struct {
	Path      string `json:"path"`
	Kind      string `json:"kind"`
	Additions *int   `json:"additions"`
	Deletions *int   `json:"deletions"`
}

// PrCompare is a pull request's diff: origin/<branch> against its merge base with
// origin/<base>.
type PrCompare struct {
	MergeBase string   `json:"mergeBase"`
	HeadSha   string   `json:"headSha"`
	Files     []PrFile `json:"files"`
}

// remoteSha resolves origin/<branch> to a commit; false when origin has no such branch.
func (s *Service) remoteSha(ctx context.Context, branch string) (string, bool) {
	if strings.TrimSpace(branch) == "" {
		return "", false
	}
	out, _, err := s.run(ctx, localTimeout, "rev-parse", "--verify", "--quiet", "refs/remotes/origin/"+branch+"^{commit}")
	if err != nil {
		return "", false
	}
	return strings.TrimSpace(out), true
}

// Compare reads the files origin/<branch> changes since it left origin/<base>. It does not
// fetch: callers fetch first. Renames count as a deletion plus an addition.
func (s *Service) Compare(ctx context.Context, base, branch string) (*PrCompare, error) {
	head, ok := s.remoteSha(ctx, branch)
	if !ok {
		return nil, ErrBranchNotPushed
	}
	baseSha, ok := s.remoteSha(ctx, base)
	if !ok {
		return nil, ErrUnknownRef
	}
	out, stderr, err := s.run(ctx, localTimeout, "merge-base", baseSha, head)
	if err != nil {
		return nil, gitFailure("merge-base", out, stderr, err, nil)
	}
	mergeBase := strings.TrimSpace(out)
	names, stderr, err := s.run(ctx, localTimeout, "diff", "--no-renames", "--name-status", "-z", mergeBase, head)
	if err != nil {
		return nil, gitFailure("diff", names, stderr, err, nil)
	}
	nums, stderr, err := s.run(ctx, localTimeout, "diff", "--no-renames", "--numstat", "-z", mergeBase, head)
	if err != nil {
		return nil, gitFailure("diff", nums, stderr, err, nil)
	}
	counts := map[string][2]*int{}
	for _, rec := range strings.Split(nums, "\x00") {
		parts := strings.SplitN(rec, "\t", 3)
		if len(parts) != 3 {
			continue
		}
		add, errA := strconv.Atoi(parts[0])
		del, errD := strconv.Atoi(parts[1])
		if errA != nil || errD != nil { // "-\t-" marks a binary file
			counts[parts[2]] = [2]*int{nil, nil}
			continue
		}
		counts[parts[2]] = [2]*int{&add, &del}
	}
	files := []PrFile{}
	tokens := strings.Split(strings.TrimSuffix(names, "\x00"), "\x00")
	for i := 0; i+1 < len(tokens); i += 2 {
		path := tokens[i+1]
		kind := "modified"
		switch tokens[i] {
		case "A":
			kind = "added"
		case "D":
			kind = "deleted"
		}
		c := counts[path]
		files = append(files, PrFile{Path: path, Kind: kind, Additions: c[0], Deletions: c[1]})
	}
	sort.Slice(files, func(i, j int) bool { return files[i].Path < files[j].Path })
	return &PrCompare{MergeBase: mergeBase, HeadSha: head, Files: files}, nil
}

// DefaultBase is origin's default branch: origin/HEAD, else main, else master, else "".
func (s *Service) DefaultBase(ctx context.Context) (string, error) {
	out, _, err := s.run(ctx, localTimeout, "symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD")
	if err == nil {
		if b := strings.TrimPrefix(strings.TrimSpace(out), "origin/"); b != "" {
			return b, nil
		}
	}
	for _, b := range []string{"main", "master"} {
		if _, ok := s.remoteSha(ctx, b); ok {
			return b, nil
		}
	}
	return "", nil
}

// IsMerged reports whether headSha is already in origin/<base>. An unknown sha or base is
// not merged.
func (s *Service) IsMerged(ctx context.Context, headSha, base string) (bool, error) {
	baseSha, ok := s.remoteSha(ctx, base)
	if !ok {
		return false, nil
	}
	return s.isAncestor(ctx, headSha, baseSha), nil
}
