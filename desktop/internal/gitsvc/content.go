package gitsvc

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"unicode/utf8"

	"github.com/go-git/go-git/v5/plumbing/object"
)

// binarySniffBytes is how much of a blob is inspected to classify it.
const binarySniffBytes = 8000

// FileContent returns the contents of path at ref.
//
// An empty ref reads the file from disk (the uncommitted state the Project view
// shows); any other ref reads the blob from that revision.
//
// Reads are capped at Options.MaxFileBytes and binary blobs return
// Binary: true with empty Content rather than dumping bytes into the webview.
func (s *Service) FileContent(ctx context.Context, path, ref string) (*FileContent, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	abs, clean, err := s.resolve(path)
	if err != nil {
		return nil, err
	}
	if clean == "" {
		return nil, fmt.Errorf("gitsvc: file content: %w", ErrNotFound)
	}

	var (
		data []byte
		size int64
	)
	if isWorktreeRef(ref) {
		data, size, err = s.readWorktreeFile(abs)
	} else {
		data, size, err = s.readBlob(ref, clean)
	}
	if err != nil {
		return nil, err
	}

	out := &FileContent{Path: clean, Ref: refLabel(ref), Size: size}
	if isBinary(data) {
		out.Binary = true
		return out, nil
	}
	out.Truncated = size > int64(len(data))
	out.Content = string(data)
	return out, nil
}

func (s *Service) readWorktreeFile(abs string) ([]byte, int64, error) {
	info, err := os.Stat(abs)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, 0, fmt.Errorf("gitsvc: stat: %w", ErrNotFound)
		}
		return nil, 0, fmt.Errorf("gitsvc: stat: %w", err)
	}
	if info.IsDir() {
		return nil, 0, fmt.Errorf("gitsvc: %q is a directory: %w", abs, ErrNotFound)
	}
	f, err := os.Open(abs)
	if err != nil {
		return nil, 0, fmt.Errorf("gitsvc: open: %w", err)
	}
	defer f.Close()

	data, err := io.ReadAll(io.LimitReader(f, s.opts.MaxFileBytes))
	if err != nil {
		return nil, 0, fmt.Errorf("gitsvc: read: %w", err)
	}
	return data, info.Size(), nil
}

func (s *Service) readBlob(ref, clean string) ([]byte, int64, error) {
	tree, err := s.resolveTree(ref)
	if err != nil {
		return nil, 0, err
	}
	entry, err := tree.File(clean)
	if err != nil {
		if errors.Is(err, object.ErrFileNotFound) || errors.Is(err, object.ErrDirectoryNotFound) {
			return nil, 0, fmt.Errorf("gitsvc: %q at %q: %w", clean, ref, ErrNotFound)
		}
		return nil, 0, fmt.Errorf("gitsvc: tree file %q: %w", clean, err)
	}
	reader, err := entry.Reader()
	if err != nil {
		return nil, 0, fmt.Errorf("gitsvc: blob reader %q: %w", clean, err)
	}
	defer reader.Close()

	data, err := io.ReadAll(io.LimitReader(reader, s.opts.MaxFileBytes))
	if err != nil {
		return nil, 0, fmt.Errorf("gitsvc: read blob %q: %w", clean, err)
	}
	return data, entry.Size, nil
}

// isBinary classifies a blob prefix. A NUL byte is decisive; otherwise a blob
// that is not valid UTF-8 or is mostly control bytes is treated as binary.
func isBinary(data []byte) bool {
	head := data
	if len(head) > binarySniffBytes {
		head = head[:binarySniffBytes]
	}
	if len(head) == 0 {
		return false
	}
	if bytes.IndexByte(head, 0) >= 0 {
		return true
	}
	if !utf8.Valid(head) {
		return true
	}
	control := 0
	for _, b := range head {
		if b < 0x09 || (b > 0x0d && b < 0x20) {
			control++
		}
	}
	return control*100/len(head) > 10
}

func refLabel(ref string) string {
	if isWorktreeRef(ref) {
		return WorktreeRef
	}
	return ref
}

// pathJoinOS joins a repo-relative slash path onto an absolute OS path.
func pathJoinOS(root, rel string) string {
	if rel == "" {
		return root
	}
	return filepath.Join(root, filepath.FromSlash(rel))
}
