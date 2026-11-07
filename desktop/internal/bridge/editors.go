package bridge

import (
	"context"
	"os/exec"
	"path/filepath"
	"strings"

	"github.com/frannpineroo/teamup/desktop/internal/gitsvc"
)

type EditorDTO struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Installed bool   `json:"installed"`
}

func appInstalled(app string) bool {
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	return exec.CommandContext(ctx, "open", "-Ra", app).Run() == nil
}

func openWith(app string, paths ...string) error {
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	return exec.CommandContext(ctx, "open", append([]string{"-a", app}, paths...)...).Run()
}

func (b *Bridge) EditorList() []EditorDTO {
	return []EditorDTO{
		{ID: "vscode", Name: "Visual Studio Code", Installed: b.AppInstalled("Visual Studio Code")},
		{ID: "cursor", Name: "Cursor", Installed: b.AppInstalled("Cursor")},
	}
}

func (b *Bridge) EditorOpen(editor, path string) error {
	var app string
	switch editor {
	case "vscode":
		app = "Visual Studio Code"
	case "cursor":
		app = "Cursor"
	default:
		return &Error{Code: "bad_request", Message: "unknown editor"}
	}
	_, err := read(b, func(_ context.Context, svc *gitsvc.Service) (struct{}, error) {
		root := svc.Root()
		file := filepath.Join(root, path)
		rel, err := filepath.Rel(root, file)
		if err != nil || filepath.IsAbs(path) || filepath.IsAbs(rel) || strings.HasPrefix(rel, "..") {
			return struct{}{}, &Error{Code: "bad_request", Message: "invalid path"}
		}
		if !b.AppInstalled(app) {
			return struct{}{}, &Error{Code: "editor_missing", Message: "editor is not installed"}
		}
		return struct{}{}, b.OpenWith(app, root, file)
	})
	return err
}
