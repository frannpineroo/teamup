package bridge

import (
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/frannpineroo/teamup/desktop/internal/gitsvc"
)

// FolderInfo describes a clone picked or cloned on Home: its root, its origin URL and the
// session's projects whose repoUrl is the same repository.
type FolderInfo struct {
	Root      string   `json:"root"`
	RemoteURL string   `json:"remoteUrl"`
	Matches   []string `json:"matches"`
}

// Recent is a project linked on this device, for Home.
type Recent struct {
	WorkspaceID  string     `json:"workspaceId"`
	LocalPath    string     `json:"localPath"`
	DisplayPath  string     `json:"displayPath"`
	LastOpenedAt *time.Time `json:"lastOpenedAt"`
	Missing      bool       `json:"missing"`
}

func (b *Bridge) CreateWorkspace(inputJSON string) (json.RawMessage, error) {
	var input map[string]any
	if err := json.Unmarshal([]byte(inputJSON), &input); err != nil || input == nil {
		return nil, &Error{Code: "bad_request", Message: "project must be a JSON object"}
	}
	out, err := b.org(http.MethodPost, "/v1/workspaces", input)
	if err != nil {
		return nil, err
	}
	b.refreshMe()
	return out, nil
}

func (b *Bridge) UpdateWorkspace(workspaceID, patchJSON string) (json.RawMessage, error) {
	var patch map[string]any
	if err := json.Unmarshal([]byte(patchJSON), &patch); err != nil || patch == nil {
		return nil, &Error{Code: "bad_request", Message: "patch must be a JSON object"}
	}
	out, err := b.org(http.MethodPatch, "/v1/workspaces/"+url.PathEscape(workspaceID), patch)
	if err != nil {
		return nil, err
	}
	b.refreshMe()
	// Name, repo and default branch live in the snapshot's workspace, which is not op-driven.
	b.refreshWorkspaces()
	return out, nil
}

func (b *Bridge) ListWorkspaceMembers(workspaceID string) (json.RawMessage, error) {
	return b.org(http.MethodGet, "/v1/workspaces/"+url.PathEscape(workspaceID)+"/members", nil)
}

func (b *Bridge) CreateInvitation(workspaceID, email, role string) (json.RawMessage, error) {
	return b.org(http.MethodPost, "/v1/workspaces/"+url.PathEscape(workspaceID)+"/invitations",
		map[string]string{"email": email, "role": role})
}

func (b *Bridge) ListInvitations(workspaceID string) (json.RawMessage, error) {
	return b.org(http.MethodGet, "/v1/workspaces/"+url.PathEscape(workspaceID)+"/invitations", nil)
}

func (b *Bridge) RevokeInvitation(workspaceID, invitationID string) error {
	_, err := b.org(http.MethodDelete,
		"/v1/workspaces/"+url.PathEscape(workspaceID)+"/invitations/"+url.PathEscape(invitationID), nil)
	return err
}

func (b *Bridge) AcceptInvitation(token string) (json.RawMessage, error) {
	out, err := b.org(http.MethodPost, "/v1/invitations/accept", map[string]string{"token": token})
	if err != nil {
		return nil, err
	}
	b.refreshMe()
	return out, nil
}

// ListMyInvitations returns GET /v1/invitations/mine.
func (b *Bridge) ListMyInvitations() (json.RawMessage, error) {
	return b.org(http.MethodGet, "/v1/invitations/mine", nil)
}

// AcceptInvitationByID accepts one of ListMyInvitations and refreshes the cached /me.
func (b *Bridge) AcceptInvitationByID(id string) (json.RawMessage, error) {
	out, err := b.org(http.MethodPost, "/v1/invitations/"+url.PathEscape(id)+"/accept", nil)
	if err != nil {
		return nil, err
	}
	b.refreshMe()
	return out, nil
}

func (b *Bridge) DeclineInvitation(id string) error {
	_, err := b.org(http.MethodPost, "/v1/invitations/"+url.PathEscape(id)+"/decline", nil)
	return err
}

// refreshMe re-reads /v1/me into the cache, so matches and an offline start see the new
// project. Best effort: the next Session call heals a failure.
func (b *Bridge) refreshMe() {
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	if me, err := b.auth.Me(ctx); err == nil {
		_ = b.remember(ctx, me)
	}
}

func (b *Bridge) RecentWorkspaces() ([]Recent, error) {
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	rows, err := b.store.RecentFolders(ctx)
	if err != nil {
		return nil, toError(err)
	}
	home := b.HomeDir
	if home == "" {
		home, _ = os.UserHomeDir()
	}
	out := make([]Recent, 0, len(rows))
	for _, r := range rows {
		_, statErr := os.Stat(r.LocalPath)
		out = append(out, Recent{WorkspaceID: r.WorkspaceID, LocalPath: r.LocalPath, DisplayPath: tildify(r.LocalPath, home),
			LastOpenedAt: r.LastOpenedAt, Missing: statErr != nil})
	}
	return out, nil
}

func tildify(path, home string) string {
	if home == "" {
		return path
	}
	if path == home {
		return "~"
	}
	if rel, ok := strings.CutPrefix(path, home+string(filepath.Separator)); ok {
		return filepath.Join("~", rel)
	}
	return path
}

func (b *Bridge) InspectFolder(path string) (FolderInfo, error) {
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	return b.inspect(ctx, path)
}

func (b *Bridge) CloneTo(url, parentDir string) (FolderInfo, error) {
	ctx, cancel := context.WithTimeout(context.Background(), cloneTimeout)
	defer cancel()
	dest, err := gitsvc.Clone(ctx, url, parentDir)
	if err != nil {
		return FolderInfo{}, gitError(err)
	}
	return b.inspect(ctx, dest)
}

func (b *Bridge) inspect(ctx context.Context, path string) (FolderInfo, error) {
	root, err := gitsvc.IsRepo(path)
	if err != nil {
		return FolderInfo{}, gitError(err)
	}
	remote, err := gitsvc.OriginURL(root)
	if err != nil {
		return FolderInfo{}, gitError(err)
	}
	info := FolderInfo{Root: root, RemoteURL: remote, Matches: []string{}}
	key := gitsvc.NormalizeRepoURL(remote)
	if key == "" {
		return info, nil
	}
	me, found, err := b.store.Me(ctx)
	if err != nil || !found {
		return info, toError(err)
	}
	var body struct {
		Workspaces []struct {
			ID      string  `json:"id"`
			RepoURL *string `json:"repoUrl"`
		} `json:"workspaces"`
	}
	if err := json.Unmarshal(me, &body); err != nil {
		return info, nil
	}
	for _, w := range body.Workspaces {
		if w.RepoURL != nil && gitsvc.NormalizeRepoURL(*w.RepoURL) == key {
			info.Matches = append(info.Matches, w.ID)
		}
	}
	return info, nil
}

func (b *Bridge) LinkWorkspace(workspaceID, path string) (Folder, error) {
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	return b.linkTo(ctx, workspaceID, path)
}

// CloseWorkspace leaves the active project: git calls answer not_linked and its sync
// loop stops until a snapshot of some project is loaded again.
func (b *Bridge) CloseWorkspace() error {
	if id := b.activeID(); id != "" {
		b.forget(id)
	}
	return nil
}

// forgotten is what forget undid, so a refused leave or delete can put it back.
type forgotten struct {
	id      string
	active  bool
	syncing bool
}

// forget stops syncing workspaceID and, when it is the active one, leaves it.
func (b *Bridge) forget(workspaceID string) forgotten {
	f := forgotten{id: workspaceID, active: b.activeID() == workspaceID}
	if f.active {
		b.setActive("")
	}
	b.mu.Lock()
	w := b.workspaces[workspaceID]
	delete(b.workspaces, workspaceID)
	b.mu.Unlock()
	if w != nil {
		f.syncing = true
		w.Stop()
	}
	return f
}

// restore undoes forget after the server refused: the project stays open and syncing.
func (b *Bridge) restore(f forgotten) {
	if f.active {
		b.setActive(f.id)
	}
	if !f.syncing {
		return
	}
	w, err := b.workspace(f.id)
	if err != nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	head, err := b.store.Head(ctx, f.id)
	if err != nil {
		return
	}
	_ = w.Resume(ctx, head)
}

func (b *Bridge) UpdateMember(workspaceID, userID, role string) (json.RawMessage, error) {
	out, err := b.org(http.MethodPatch,
		"/v1/workspaces/"+url.PathEscape(workspaceID)+"/members/"+url.PathEscape(userID), map[string]string{"role": role})
	if err != nil {
		return nil, err
	}
	b.refreshMe()
	return out, nil
}

// RemoveMember removes userID from the project; for the signed-in user it is leaving, so
// this device stops syncing the project first.
func (b *Bridge) RemoveMember(workspaceID, userID string) error {
	self := userID == b.userID(context.Background())
	var f forgotten
	if self {
		f = b.forget(workspaceID)
	}
	_, err := b.org(http.MethodDelete,
		"/v1/workspaces/"+url.PathEscape(workspaceID)+"/members/"+url.PathEscape(userID), nil)
	switch {
	case err == nil:
		b.refreshMe()
	case self:
		b.restore(f)
	}
	return err
}

// DeleteWorkspace deletes the project; this device stops syncing it first.
func (b *Bridge) DeleteWorkspace(workspaceID string) error {
	f := b.forget(workspaceID)
	_, err := b.org(http.MethodDelete, "/v1/workspaces/"+url.PathEscape(workspaceID), nil)
	if err != nil {
		b.restore(f)
		return err
	}
	b.refreshMe()
	return nil
}
