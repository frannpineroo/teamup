package gitsvc

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"

	"github.com/frannpineroo/teamup/desktop/internal/dbschema"
)

// SchemaRead is the project's database schema as its repository files define it: on disk
// (Current) and at HEAD (Head, nil without commits). Unchanged answers a matching stamp
// without reading any file.
type SchemaRead struct {
	Stamp     string           `json:"stamp"`
	Unchanged bool             `json:"unchanged"`
	Current   *dbschema.Schema `json:"current,omitempty"`
	Head      *dbschema.Schema `json:"head,omitempty"`
	Files     []string         `json:"files,omitempty"`
}

const maxSchemaFiles = 2000

func isSchemaFile(p string) bool {
	base := strings.ToLower(path.Base(p))
	return base == "schema.prisma" || (strings.HasSuffix(base, ".sql") && !strings.HasSuffix(base, ".down.sql"))
}

func schemaFiles(node *FileNode) []string {
	var out []string
	var walk func(n *FileNode)
	walk = func(n *FileNode) {
		if n.Kind == "file" && isSchemaFile(n.Path) {
			out = append(out, n.Path)
		}
		for _, c := range n.Children {
			walk(c)
		}
	}
	walk(node)
	sort.Strings(out)
	return out
}

// Schema reads the SQL migrations and schema.prisma files of the clone, in path order.
func (s *Service) Schema(ctx context.Context, stamp string) (*SchemaRead, error) {
	tree, err := s.Tree(ctx, WorktreeRef)
	if err != nil {
		return nil, err
	}
	files := schemaFiles(tree)
	head, _ := s.Head(ctx) // "" without commits
	sum := s.schemaStamp(head, files)
	if stamp != "" && stamp == sum {
		return &SchemaRead{Stamp: sum, Unchanged: true}, nil
	}
	out := &SchemaRead{Stamp: sum, Files: []string{}}
	out.Current = s.applySchemaFiles(ctx, files, WorktreeRef, &out.Files)
	if head != "" {
		headTree, err := s.Tree(ctx, "HEAD")
		if err != nil {
			return nil, err
		}
		out.Head = s.applySchemaFiles(ctx, schemaFiles(headTree), "HEAD", nil)
	}
	return out, nil
}

// schemaStamp changes when HEAD moves or a schema file on disk is added, removed or
// written.
func (s *Service) schemaStamp(head string, files []string) string {
	h := sha256.New()
	fmt.Fprintln(h, head)
	for _, f := range files {
		if st, err := os.Stat(filepath.Join(s.root, filepath.FromSlash(f))); err == nil {
			fmt.Fprintf(h, "%s\t%d\t%d\n", f, st.Size(), st.ModTime().UnixNano())
		}
	}
	return hex.EncodeToString(h.Sum(nil))
}

func (s *Service) applySchemaFiles(ctx context.Context, files []string, ref string, applied *[]string) *dbschema.Schema {
	sc := dbschema.New()
	if len(files) > maxSchemaFiles {
		sc.Warnings = append(sc.Warnings, dbschema.Warning{Message: fmt.Sprintf("only the first %d schema files are read", maxSchemaFiles)})
		files = files[:maxSchemaFiles]
	}
	for _, f := range files {
		fc, err := s.FileContent(ctx, f, ref)
		if err != nil || fc.Binary || fc.Truncated {
			sc.Warnings = append(sc.Warnings, dbschema.Warning{Path: f, Message: "file not read (too big, binary or unreadable)"})
			continue
		}
		if strings.EqualFold(path.Base(f), "schema.prisma") {
			sc.ApplyPrisma(f, fc.Content)
		} else {
			sc.ApplySQL(f, fc.Content)
		}
		if applied != nil {
			*applied = append(*applied, f)
		}
	}
	return sc
}
