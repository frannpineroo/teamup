package bridge

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/frannpineroo/teamup/desktop/internal/agentsessions"
	"github.com/frannpineroo/teamup/desktop/internal/gitsvc"
)

func (b *Bridge) AgentSessions() ([]agentsessions.Session, error) {
	list, err := b.Sessions.List()
	return list, toError(err)
}
func cleanSessionDir(dir string) string {
	if resolved, err := filepath.EvalSymlinks(dir); err == nil {
		return filepath.Clean(resolved)
	}
	return filepath.Clean(dir)
}
func (b *Bridge) WorkspaceForDir(dir string) (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	rows, err := b.store.RecentFolders(ctx)
	if err != nil {
		return "", toError(err)
	}
	dir = cleanSessionDir(dir)
	for _, row := range rows {
		root := cleanSessionDir(row.LocalPath)
		if dir == root {
			return row.WorkspaceID, nil
		}
		svc, err := gitsvc.Open(ctx, root, gitsvc.Options{})
		if err != nil {
			continue
		}
		list, err := svc.Worktrees(ctx)
		if err != nil {
			continue
		}
		for _, w := range list {
			if dir == cleanSessionDir(w.Path) {
				return row.WorkspaceID, nil
			}
		}
	}
	for _, row := range rows {
		if strings.HasPrefix(dir, cleanSessionDir(row.LocalPath)+".worktrees"+string(filepath.Separator)) {
			return row.WorkspaceID, nil
		}
	}
	return "", nil
}
func (b *Bridge) AgentSessionModified(agent, sessionID string) (time.Time, error) {
	path, ok := b.Sessions.Path(agent, sessionID)
	if !ok {
		return time.Time{}, &Error{Code: "bad_session", Message: "session not found"}
	}
	info, err := os.Stat(path)
	if err != nil {
		return time.Time{}, toError(err)
	}
	return info.ModTime(), nil
}
