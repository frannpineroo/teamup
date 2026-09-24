// Package gitsvc reads a real local git clone and returns DTOs shaped for the
// teamup frontend. It has no dependency on Wails and is therefore testable as a
// plain Go package.
//
// Every DTO in this file is serialised with the same camelCase field names the
// HTTP client uses, so the frontend can swap the bridge implementation in
// without branching (see the "Local-first client contract" in shared/api.md).
package gitsvc

import "time"

// Kind values for FileNode.Kind. Mirrors frontend/src/types.ts FileKind.
const (
	KindDir  = "dir"
	KindFile = "file"
)

// DiffLine types. Mirrors frontend/src/types.ts DiffLine.
const (
	DiffContext = "ctx"
	DiffAdd     = "add"
	DiffDel     = "del"
)

// FileNode is a node in the worktree tree. Children is nil for files.
type FileNode struct {
	Name     string      `json:"name"`
	Path     string      `json:"path"`
	Kind     string      `json:"kind"`
	Children []*FileNode `json:"children,omitempty"`
}

// clone returns a deep copy so cached trees can never be mutated by a caller.
func (n *FileNode) clone() *FileNode {
	if n == nil {
		return nil
	}
	out := &FileNode{Name: n.Name, Path: n.Path, Kind: n.Kind}
	if n.Children != nil {
		out.Children = make([]*FileNode, len(n.Children))
		for i, c := range n.Children {
			out.Children[i] = c.clone()
		}
	}
	return out
}

// FileContent is the payload behind the Project view's code pane.
//
// Binary reports that the blob is not text; Content is empty in that case so the
// UI renders a placeholder instead of garbage. Truncated reports that the file
// exceeded the configured byte cap and Content holds only the leading bytes.
type FileContent struct {
	Path      string `json:"path"`
	Ref       string `json:"ref"`
	Content   string `json:"content"`
	Size      int64  `json:"size"`
	Binary    bool   `json:"binary"`
	Truncated bool   `json:"truncated"`
}

// DiffLine is one rendered row of a diff. OldLine and NewLine are 1-based and
// zero when the line does not exist on that side.
type DiffLine struct {
	Type    string `json:"type"`
	Text    string `json:"text"`
	OldLine int    `json:"oldLine"`
	NewLine int    `json:"newLine"`
}

// Status is the working-tree status split the way the UI presents it.
type Status struct {
	Staged    []string `json:"staged"`
	Unstaged  []string `json:"unstaged"`
	Untracked []string `json:"untracked"`
	// Changes has one entry per path that differs from HEAD in the index or on disk.
	Changes []Change `json:"changes"`
}

// Change kinds. Mirrors frontend/src/client/types.ts GitChange.
const (
	ChangeModified = "modified"
	ChangeAdded    = "added"
	ChangeDeleted  = "deleted"
)

// Change is one path that differs from HEAD, whether staged or not.
type Change struct {
	Path string `json:"path"`
	Kind string `json:"kind"`
}

// Branch is one local branch.
type Branch struct {
	Name    string `json:"name"`
	Hash    string `json:"hash"`
	Current bool   `json:"current"`
}

// Commit is a single entry of the commit log.
type Commit struct {
	Hash        string    `json:"hash"`
	ShortHash   string    `json:"shortHash"`
	Message     string    `json:"message"`
	AuthorName  string    `json:"authorName"`
	AuthorEmail string    `json:"authorEmail"`
	At          time.Time `json:"at"`
}
