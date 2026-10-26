package api

import (
	"encoding/json"
	"errors"
	"net/http"
	"sort"
	"strings"
	"time"
	"unicode"

	"github.com/go-chi/chi/v5"

	"github.com/frannpineroo/teamup/server/internal/crypto"
	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/ops"
	"github.com/frannpineroo/teamup/server/internal/store"
)

// workspaceFields is the body of POST and PATCH /v1/workspaces. Absent fields are nil;
// repoUrl also tells absent from null, since null (like "") clears it.
type workspaceFields struct {
	Name          *string        `json:"name"`
	RepoURL       optionalString `json:"repoUrl"`
	DefaultBranch *string        `json:"defaultBranch"`
}

// optionalString is a JSON field that may be absent (Set false), null or a string.
type optionalString struct {
	Set   bool
	Value *string
}

func (o *optionalString) UnmarshalJSON(b []byte) error {
	o.Set = true
	return json.Unmarshal(b, &o.Value)
}

// apply validates the present fields and writes them into ws; create requires a name and
// defaults the branch to main. It returns the bad_request message, or "".
func (f workspaceFields) apply(ws *domain.Workspace, create bool) string {
	if f.Name != nil || create {
		name := ""
		if f.Name != nil {
			name = strings.TrimSpace(*f.Name)
		}
		if name == "" || len(name) > 100 {
			return "name is required and must be at most 100 characters"
		}
		ws.Name = name
	}
	if f.RepoURL.Set {
		u := ""
		if f.RepoURL.Value != nil {
			u = strings.TrimSpace(*f.RepoURL.Value)
		}
		if len(u) > 500 {
			return "repoUrl must be at most 500 characters"
		}
		ws.RepoURL = nil
		if u != "" {
			ws.RepoURL = &u
		}
	}
	if f.DefaultBranch != nil {
		b := strings.TrimSpace(*f.DefaultBranch)
		if b == "" || len(b) > 200 || strings.IndexFunc(b, unicode.IsSpace) >= 0 {
			return "defaultBranch must be 1 to 200 characters without spaces"
		}
		ws.DefaultBranch = b
	} else if create {
		ws.DefaultBranch = "main"
	}
	return ""
}

func toWorkspaceDTO(ws domain.Workspace, role domain.OrgRole) workspaceDTO {
	return workspaceDTO{ID: ws.ID, OrgID: ws.OrgID, Name: ws.Name, RepoURL: ws.RepoURL, DefaultBranch: ws.DefaultBranch, Role: role}
}

// projectMember loads the path's workspace and the caller's membership in it: not_found
// when the workspace does not exist, forbidden when the caller is not a member.
func (s *Server) projectMember(w http.ResponseWriter, r *http.Request) (*domain.Workspace, *domain.WorkspaceMembership, bool) {
	ctx := r.Context()
	ws, err := s.store.GetWorkspace(ctx, chi.URLParam(r, "id"))
	if err != nil {
		s.storeError(w, r, err, "workspace not found", "")
		return nil, nil, false
	}
	m, err := s.store.GetWorkspaceMembership(ctx, ws.ID, claimsFrom(r).UserID())
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusForbidden, CodeForbidden, "not a member of this workspace")
		return nil, nil, false
	} else if err != nil {
		s.internal(w, r, err)
		return nil, nil, false
	}
	return ws, m, true
}

// projectAdmin is projectMember plus the owner or admin role in the workspace.
func (s *Server) projectAdmin(w http.ResponseWriter, r *http.Request) (*domain.Workspace, *domain.WorkspaceMembership, bool) {
	ws, m, ok := s.projectMember(w, r)
	if !ok {
		return nil, nil, false
	}
	if !m.Role.CanAdmin() {
		writeError(w, http.StatusForbidden, CodeForbidden, "only project owners and admins can do this")
		return nil, nil, false
	}
	return ws, m, true
}

// personalOrg is the caller's oldest org with the owner role, or nil when there is none.
func (s *Server) personalOrg(r *http.Request, userID string) (*domain.Organization, error) {
	orgs, err := s.store.ListOrgsForUser(r.Context(), userID)
	if err != nil {
		return nil, err
	}
	var best *domain.Organization
	for i := range orgs {
		o := orgs[i]
		if o.Role != domain.RoleOwner {
			continue
		}
		if best == nil || o.CreatedAt.Before(best.CreatedAt) || (o.CreatedAt.Equal(best.CreatedAt) && o.ID < best.ID) {
			org := o.Organization
			best = &org
		}
	}
	return best, nil
}

// handleCreateWorkspace is POST /v1/workspaces: a project in the caller's personal org,
// which is created first when the caller owns no org yet.
func (s *Server) handleCreateWorkspace(w http.ResponseWriter, r *http.Request) {
	var req workspaceFields
	if !decodeJSON(w, r, &req) {
		return
	}
	now := s.now()
	ws := domain.Workspace{CreatedAt: now, UpdatedAt: now}
	if msg := req.apply(&ws, true); msg != "" {
		writeError(w, http.StatusBadRequest, CodeBadRequest, msg)
		return
	}
	ctx := r.Context()
	userID := claimsFrom(r).UserID()
	user, err := s.store.GetUser(ctx, userID)
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusUnauthorized, CodeUnauthorized, "account no longer exists")
		return
	} else if err != nil {
		s.internal(w, r, err)
		return
	}
	if ws.ID, err = crypto.RandomID("ws"); err != nil {
		s.internal(w, r, err)
		return
	}
	p := store.NewProject{Workspace: ws, OwnerID: userID, At: now}
	org, err := s.personalOrg(r, userID)
	if err != nil {
		s.internal(w, r, err)
		return
	}
	if org != nil {
		p.Workspace.OrgID = org.ID
	} else {
		name := strings.TrimSpace(user.Name)
		if name == "" {
			name, _, _ = strings.Cut(user.Email, "@")
		}
		orgID, err := crypto.RandomID("org")
		if err != nil {
			s.internal(w, r, err)
			return
		}
		p.Org = &domain.Organization{ID: orgID, Name: name, LicenseKind: domain.LicenseStandard, CreatedAt: now, UpdatedAt: now}
		p.Workspace.OrgID = orgID
	}
	base := ""
	if p.Org != nil {
		base = slugify(p.Org.Name)
	}
	for attempt := 1; ; attempt++ {
		if p.Org != nil {
			p.Org.Slug = slugAttempt(base, attempt)
		}
		err = s.store.CreateProject(ctx, p)
		if err == nil || p.Org == nil || !errors.Is(err, store.ErrConflict) || attempt == 20 {
			break
		}
	}
	if err != nil {
		s.storeError(w, r, err, "not found", "could not create the project")
		return
	}
	writeJSON(w, http.StatusCreated, toWorkspaceDTO(p.Workspace, domain.RoleOwner))
}

// handleUpdateWorkspace is PATCH /v1/workspaces/{id}.
func (s *Server) handleUpdateWorkspace(w http.ResponseWriter, r *http.Request) {
	ws, m, ok := s.projectAdmin(w, r)
	if !ok {
		return
	}
	var req workspaceFields
	if !decodeJSON(w, r, &req) {
		return
	}
	if msg := req.apply(ws, false); msg != "" {
		writeError(w, http.StatusBadRequest, CodeBadRequest, msg)
		return
	}
	ws.UpdatedAt = s.now()
	if err := s.store.UpdateWorkspace(r.Context(), ws); err != nil {
		s.storeError(w, r, err, "workspace not found", "conflict")
		return
	}
	writeJSON(w, http.StatusOK, toWorkspaceDTO(*ws, m.Role))
}

// handleListWorkspaceMembers is GET /v1/workspaces/{id}/members.
func (s *Server) handleListWorkspaceMembers(w http.ResponseWriter, r *http.Request) {
	ws, _, ok := s.projectMember(w, r)
	if !ok {
		return
	}
	members, err := s.store.ListWorkspaceMembers(r.Context(), ws.ID)
	if err != nil {
		s.storeError(w, r, err, "workspace not found", "conflict")
		return
	}
	type memberDTO struct {
		User userDTO        `json:"user"`
		Role domain.OrgRole `json:"role"`
	}
	out := make([]memberDTO, 0, len(members))
	for _, mem := range members {
		out = append(out, memberDTO{User: toUserDTO(mem.User), Role: mem.Role})
	}
	writeJSON(w, http.StatusOK, map[string]any{"members": out})
}

// handleCreateWorkspaceInvitation is POST /v1/workspaces/{id}/invitations. The raw token
// is returned exactly once and only its hash is stored. Only project owners invite owners.
func (s *Server) handleCreateWorkspaceInvitation(w http.ResponseWriter, r *http.Request) {
	ws, m, ok := s.projectAdmin(w, r)
	if !ok {
		return
	}
	var req struct {
		Email string         `json:"email"`
		Role  domain.OrgRole `json:"role"`
	}
	if !decodeJSON(w, r, &req) {
		return
	}
	email := strings.ToLower(strings.TrimSpace(req.Email))
	if !validEmail(email) {
		writeError(w, http.StatusBadRequest, CodeBadRequest, "a valid email is required")
		return
	}
	if req.Role == "" {
		req.Role = domain.RoleMember
	}
	if !req.Role.Valid() {
		writeError(w, http.StatusBadRequest, CodeBadRequest, "role must be owner, admin, member or guest")
		return
	}
	if req.Role == domain.RoleOwner && m.Role != domain.RoleOwner {
		writeError(w, http.StatusForbidden, CodeForbidden, "only owners can invite owners")
		return
	}

	ctx := r.Context()
	if u, err := s.store.GetUserByEmail(ctx, email); err == nil {
		if _, err := s.store.GetWorkspaceMembership(ctx, ws.ID, u.ID); err == nil {
			writeError(w, http.StatusConflict, CodeConflict, "that person is already in this project")
			return
		} else if !errors.Is(err, store.ErrNotFound) {
			s.internal(w, r, err)
			return
		}
	} else if !errors.Is(err, store.ErrNotFound) {
		s.internal(w, r, err)
		return
	}

	token, err := crypto.RandomToken(32)
	if err != nil {
		s.internal(w, r, err)
		return
	}
	now := s.now()
	inv, err := s.store.GetPendingInvitation(ctx, ws.ID, email)
	switch {
	case err == nil && now.Before(inv.ExpiresAt):
		writeError(w, http.StatusConflict, CodeConflict, "a pending invitation for that email already exists")
		return
	case err == nil:
		// An expired pending invitation would block the unique constraint forever, so it is
		// reissued with a fresh token instead.
		inv.Role = req.Role
		inv.TokenHash = crypto.HashToken(token)
		inv.InvitedBy = m.UserID
		inv.ExpiresAt = now.Add(invitationTTL)
		err = s.store.UpdateInvitation(ctx, inv)
	case errors.Is(err, store.ErrNotFound):
		inv = &domain.Invitation{OrgID: ws.OrgID, WorkspaceID: ws.ID, Email: email, Role: req.Role,
			TokenHash: crypto.HashToken(token), InvitedBy: m.UserID, ExpiresAt: now.Add(invitationTTL), CreatedAt: now}
		if inv.ID, err = crypto.RandomID("inv"); err == nil {
			err = s.store.CreateInvitation(ctx, inv)
		}
	}
	if err != nil {
		s.storeError(w, r, err, "workspace not found", "a pending invitation for that email already exists")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"invitation": inv, "token": token,
		"emailSent": s.sendInvitationEmail(r, ws, inv)})
}

// sendInvitationEmail tells the invitee about inv. A failure is logged and reported as
// false: the invitation stands and the admin can still share the token.
func (s *Server) sendInvitationEmail(r *http.Request, ws *domain.Workspace, inv *domain.Invitation) bool {
	ctx := r.Context()
	inviter, err := s.store.GetUser(ctx, inv.InvitedBy)
	if err != nil {
		s.log.ErrorContext(ctx, "invitation email failed", "invitationId", inv.ID, "err", err)
		return false
	}
	if err := s.mailer.Send(ctx, invitationMessage(inviter.Name, ws.Name, inv.Role, inv.Email, inv.ExpiresAt)); err != nil {
		s.log.ErrorContext(ctx, "invitation email failed", "invitationId", inv.ID, "err", err)
		return false
	}
	return true
}

// handleListInvitations is GET /v1/workspaces/{id}/invitations: pending ones, expired and
// declined included and flagged.
func (s *Server) handleListInvitations(w http.ResponseWriter, r *http.Request) {
	ws, _, ok := s.projectAdmin(w, r)
	if !ok {
		return
	}
	list, err := s.store.ListPendingInvitations(r.Context(), ws.ID)
	if err != nil {
		s.internal(w, r, err)
		return
	}
	type pendingDTO struct {
		ID         string         `json:"id"`
		Email      string         `json:"email"`
		Role       domain.OrgRole `json:"role"`
		InvitedBy  string         `json:"invitedBy"`
		CreatedAt  time.Time      `json:"createdAt"`
		ExpiresAt  time.Time      `json:"expiresAt"`
		Expired    bool           `json:"expired"`
		Declined   bool           `json:"declined"`
		DeclinedAt *time.Time     `json:"declinedAt"`
	}
	now := s.now()
	out := make([]pendingDTO, 0, len(list))
	for _, inv := range list {
		out = append(out, pendingDTO{ID: inv.ID, Email: inv.Email, Role: inv.Role, InvitedBy: inv.InvitedBy,
			CreatedAt: inv.CreatedAt, ExpiresAt: inv.ExpiresAt, Expired: !now.Before(inv.ExpiresAt),
			Declined: inv.DeclinedAt != nil, DeclinedAt: inv.DeclinedAt})
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].CreatedAt.After(out[j].CreatedAt) })
	writeJSON(w, http.StatusOK, map[string]any{"invitations": out})
}

// handleRevokeInvitation is DELETE /v1/workspaces/{id}/invitations/{invitationId}.
func (s *Server) handleRevokeInvitation(w http.ResponseWriter, r *http.Request) {
	ws, _, ok := s.projectAdmin(w, r)
	if !ok {
		return
	}
	ctx := r.Context()
	inv, err := s.store.GetInvitation(ctx, chi.URLParam(r, "invitationId"))
	if err == nil && (inv.WorkspaceID != ws.ID || inv.AcceptedAt != nil || inv.RevokedAt != nil || inv.DeclinedAt != nil) {
		err = store.ErrNotFound
	}
	if err != nil {
		s.storeError(w, r, err, "invitation not found", "conflict")
		return
	}
	now := s.now()
	inv.RevokedAt = &now
	if err := s.store.UpdateInvitation(ctx, inv); err != nil {
		s.internal(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// targetMember loads {userId}'s membership in ws: not_found when they are not a member.
func (s *Server) targetMember(w http.ResponseWriter, r *http.Request, ws *domain.Workspace) (*domain.WorkspaceMembership, bool) {
	m, err := s.store.GetWorkspaceMembership(r.Context(), ws.ID, chi.URLParam(r, "userId"))
	if err != nil {
		s.storeError(w, r, err, "not a member of this project", "conflict")
		return nil, false
	}
	return m, true
}

// ownerCount is how many owners the workspace has.
func (s *Server) ownerCount(r *http.Request, workspaceID string) (int, error) {
	members, err := s.store.ListWorkspaceMembers(r.Context(), workspaceID)
	if err != nil {
		return 0, err
	}
	n := 0
	for _, m := range members {
		if m.Role == domain.RoleOwner {
			n++
		}
	}
	return n, nil
}

// handleUpdateMember is PATCH /v1/workspaces/{id}/members/{userId}.
func (s *Server) handleUpdateMember(w http.ResponseWriter, r *http.Request) {
	ws, me, ok := s.projectAdmin(w, r)
	if !ok {
		return
	}
	var req struct {
		Role domain.OrgRole `json:"role"`
	}
	if !decodeJSON(w, r, &req) {
		return
	}
	if !req.Role.Valid() {
		writeError(w, http.StatusBadRequest, CodeBadRequest, "role must be owner, admin, member or guest")
		return
	}
	target, ok := s.targetMember(w, r, ws)
	if !ok {
		return
	}
	if me.Role != domain.RoleOwner && (target.Role == domain.RoleOwner || req.Role == domain.RoleOwner) {
		writeError(w, http.StatusForbidden, CodeForbidden, "only owners change owners")
		return
	}
	if target.Role == domain.RoleOwner && req.Role != domain.RoleOwner {
		n, err := s.ownerCount(r, ws.ID)
		if err != nil {
			s.internal(w, r, err)
			return
		}
		if n <= 1 {
			writeError(w, http.StatusConflict, CodeConflict, "a project needs an owner")
			return
		}
	}
	target.Role = req.Role
	if err := s.store.PutWorkspaceMembership(r.Context(), target); err != nil {
		s.internal(w, r, err)
		return
	}
	user, err := s.store.GetUser(r.Context(), target.UserID)
	if err != nil {
		s.internal(w, r, err)
		return
	}
	if s.hub != nil {
		s.hub.Resync(ws.ID)
	}
	writeJSON(w, http.StatusOK, map[string]any{"user": toUserDTO(*user), "role": target.Role})
}

// handleRemoveMember is DELETE /v1/workspaces/{id}/members/{userId}: leaving when the
// user is the caller, removing someone otherwise.
func (s *Server) handleRemoveMember(w http.ResponseWriter, r *http.Request) {
	ws, me, ok := s.projectMember(w, r)
	if !ok {
		return
	}
	target, ok := s.targetMember(w, r, ws)
	if !ok {
		return
	}
	if target.UserID != me.UserID {
		if !me.Role.CanAdmin() {
			writeError(w, http.StatusForbidden, CodeForbidden, "only project owners and admins can do this")
			return
		}
		if me.Role != domain.RoleOwner && target.Role == domain.RoleOwner {
			writeError(w, http.StatusForbidden, CodeForbidden, "only owners remove owners")
			return
		}
	}
	if target.Role == domain.RoleOwner {
		n, err := s.ownerCount(r, ws.ID)
		if err != nil {
			s.internal(w, r, err)
			return
		}
		if n <= 1 {
			writeError(w, http.StatusConflict, CodeConflict, "transfer ownership first")
			return
		}
	}
	applied, err := ops.RemoveMember(r.Context(), s.store, ws.ID, me.UserID, target.UserID)
	if err != nil {
		s.internal(w, r, err)
		return
	}
	if s.hub != nil {
		s.hub.Revoke(ws.ID, target.UserID)
		if len(applied) > 0 {
			s.hub.Broadcast(ws.ID, applied)
		}
		s.hub.Resync(ws.ID)
	}
	w.WriteHeader(http.StatusNoContent)
}

// handleDeleteWorkspace is DELETE /v1/workspaces/{id}: owners only.
func (s *Server) handleDeleteWorkspace(w http.ResponseWriter, r *http.Request) {
	ws, me, ok := s.projectMember(w, r)
	if !ok {
		return
	}
	if me.Role != domain.RoleOwner {
		writeError(w, http.StatusForbidden, CodeForbidden, "only project owners can delete it")
		return
	}
	if err := s.store.DeleteWorkspace(r.Context(), ws.ID); err != nil {
		s.storeError(w, r, err, "workspace not found", "conflict")
		return
	}
	if s.hub != nil {
		s.hub.Revoke(ws.ID, "")
	}
	w.WriteHeader(http.StatusNoContent)
}
