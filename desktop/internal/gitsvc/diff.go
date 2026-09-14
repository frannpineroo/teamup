package gitsvc

import (
	"context"
	"errors"
	"fmt"
	"strings"
)

// DiffOptions tunes a single Diff call.
type DiffOptions struct {
	// ContextLines is the number of unchanged lines kept around each change.
	// Negative keeps the whole file.
	ContextLines int
	// MaxEdits bounds the Myers search; see diffLines.
	MaxEdits int
}

// Diff returns the rendered diff of path between fromRef and toRef.
//
// fromRef defaults to HEAD. toRef defaults to the working tree, which is the
// case the Project view actually shows ("Current change" is uncommitted work,
// not a commit range). A side where the file does not exist is treated as
// empty, so adds and deletes render correctly.
func (s *Service) Diff(ctx context.Context, path, fromRef, toRef string) ([]DiffLine, error) {
	return s.DiffWithOptions(ctx, path, fromRef, toRef, DiffOptions{
		ContextLines: s.opts.ContextLines,
		MaxEdits:     defaultMaxDiffEdits,
	})
}

// DiffWithOptions is Diff with explicit rendering options.
func (s *Service) DiffWithOptions(ctx context.Context, path, fromRef, toRef string, opts DiffOptions) ([]DiffLine, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if _, clean, err := s.resolve(path); err != nil {
		return nil, err
	} else if clean == "" {
		return nil, fmt.Errorf("gitsvc: diff: %w", ErrNotFound)
	}
	if fromRef == "" {
		fromRef = "HEAD"
	}
	if opts.MaxEdits == 0 {
		opts.MaxEdits = defaultMaxDiffEdits
	}

	oldText, err := s.diffSide(ctx, path, fromRef)
	if err != nil {
		return nil, err
	}
	newText, err := s.diffSide(ctx, path, toRef)
	if err != nil {
		return nil, err
	}
	if oldText == newText {
		return []DiffLine{}, nil
	}

	script, _ := diffLines(splitLines(oldText), splitLines(newText), opts.MaxEdits)
	return render(splitLines(oldText), splitLines(newText), script, opts.ContextLines), nil
}

// diffSide reads one side of the diff, mapping "file absent" to empty content
// so a newly added or deleted file diffs cleanly.
func (s *Service) diffSide(ctx context.Context, path, ref string) (string, error) {
	content, err := s.FileContent(ctx, path, ref)
	switch {
	case errors.Is(err, ErrNotFound):
		return "", nil
	case err != nil:
		return "", err
	case content.Binary:
		return "", fmt.Errorf("gitsvc: diff %q at %q: %w", path, refLabel(ref), ErrBinaryFile)
	}
	return content.Content, nil
}

// splitLines splits text into lines, dropping the trailing empty element a
// final newline would produce so a file is not reported as having a phantom
// last line.
func splitLines(text string) []string {
	if text == "" {
		return nil
	}
	text = strings.TrimSuffix(text, "\n")
	return strings.Split(text, "\n")
}

// render turns an edit script into DiffLine rows, keeping at most contextLines
// unchanged rows either side of a run of changes. Skipped regions are simply
// absent: DiffLine has no hunk-header type, and the frontend renders a flat
// list of rows.
func render(oldLines, newLines []string, script []edit, contextLines int) []DiffLine {
	keep := make([]bool, len(script))
	if contextLines < 0 {
		for i := range keep {
			keep[i] = true
		}
	} else {
		for i, e := range script {
			if e.kind == editEqual {
				continue
			}
			lo := max(0, i-contextLines)
			hi := min(len(script)-1, i+contextLines)
			for j := lo; j <= hi; j++ {
				keep[j] = true
			}
		}
	}

	out := make([]DiffLine, 0, len(script))
	for i, e := range script {
		if !keep[i] {
			continue
		}
		switch e.kind {
		case editEqual:
			out = append(out, DiffLine{
				Type:    DiffContext,
				Text:    oldLines[e.oldIdx],
				OldLine: e.oldIdx + 1,
				NewLine: e.newIdx + 1,
			})
		case editDel:
			out = append(out, DiffLine{
				Type:    DiffDel,
				Text:    oldLines[e.oldIdx],
				OldLine: e.oldIdx + 1,
			})
		case editAdd:
			out = append(out, DiffLine{
				Type:    DiffAdd,
				Text:    newLines[e.newIdx],
				NewLine: e.newIdx + 1,
			})
		}
	}
	return out
}
