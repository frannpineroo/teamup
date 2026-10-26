package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"
	"unicode"

	"github.com/go-chi/chi/v5"

	"github.com/frannpineroo/teamup/server/internal/crypto"
	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/store"
)

const invitationTTL = 7 * 24 * time.Hour

// userDTO is the user shape from shared/api.md.
type userDTO struct {
	ID        string  `json:"id"`
	Email     string  `json:"email"`
	Name      string  `json:"name"`
	Initials  string  `json:"initials"`
	Title     *string `json:"title"`
	AvatarURL *string `json:"avatarUrl"`
}

func toUserDTO(u domain.User) userDTO {
	return userDTO{ID: u.ID, Email: u.Email, Name: u.Name, Initials: u.Initials, Title: u.Title, AvatarURL: u.AvatarURL}
}

type orgDTO struct {
	ID          string             `json:"id"`
	Name        string             `json:"name"`
	Slug        string             `json:"slug"`
	LicenseKind domain.LicenseKind `json:"licenseKind"`
	Role        domain.OrgRole     `json:"role,omitempty"`
}

func toOrgDTO(o domain.Organization, role domain.OrgRole) orgDTO {
	return orgDTO{ID: o.ID, Name: o.Name, Slug: o.Slug, LicenseKind: o.LicenseKind, Role: role}
}

type workspaceDTO struct {
	ID            string         `json:"id"`
	OrgID         string         `json:"orgId"`
	Name          string         `json:"name"`
	RepoURL       *string        `json:"repoUrl"`
	DefaultBranch string         `json:"defaultBranch"`
	Role          domain.OrgRole `json:"role"`
}

// handleMe is GET /v1/me.
func (s *Server) handleMe(w http.ResponseWriter, r *http.Request) {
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
	orgs, err := s.store.ListOrgsForUser(ctx, userID)
	if err != nil {
		s.internal(w, r, err)
		return
	}
	workspaces, err := s.store.ListWorkspacesForUser(ctx, userID)
	if err != nil {
		s.internal(w, r, err)
		return
	}

	resp := struct {
		User       userDTO        `json:"user"`
		Orgs       []orgDTO       `json:"orgs"`
		Workspaces []workspaceDTO `json:"workspaces"`
	}{User: toUserDTO(*user), Orgs: []orgDTO{}, Workspaces: []workspaceDTO{}}
	for _, o := range orgs {
		resp.Orgs = append(resp.Orgs, toOrgDTO(o.Organization, o.Role))
	}
	for _, ws := range workspaces {
		resp.Workspaces = append(resp.Workspaces, workspaceDTO{ID: ws.ID, OrgID: ws.OrgID, Name: ws.Name,
			RepoURL: ws.RepoURL, DefaultBranch: ws.DefaultBranch, Role: ws.Role})
	}
	writeJSON(w, http.StatusOK, resp)
}

// handleCreateOrg is POST /v1/orgs. The slug is derived from the name, with a numeric
// suffix when it is taken.
func (s *Server) handleCreateOrg(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name string `json:"name"`
	}
	if !decodeJSON(w, r, &req) {
		return
	}
	name := strings.TrimSpace(req.Name)
	if name == "" || len(name) > 100 {
		writeError(w, http.StatusBadRequest, CodeBadRequest, "name is required and must be at most 100 characters")
		return
	}
	ctx := r.Context()
	id, err := crypto.RandomID("org")
	if err != nil {
		s.internal(w, r, err)
		return
	}
	now := s.now()
	org := &domain.Organization{ID: id, Name: name, LicenseKind: domain.LicenseStandard, CreatedAt: now, UpdatedAt: now}
	base := slugify(name)
	for attempt := 1; ; attempt++ {
		org.Slug = slugAttempt(base, attempt)
		err = s.store.CreateOrg(ctx, org)
		if err == nil || !errors.Is(err, store.ErrConflict) || attempt == 20 {
			break
		}
	}
	if err != nil {
		s.storeError(w, r, err, "not found", "could not find a free slug for this name")
		return
	}
	if err := s.store.PutOrgMembership(ctx, &domain.OrgMembership{OrgID: org.ID, UserID: claimsFrom(r).UserID(),
		Role: domain.RoleOwner, CreatedAt: now}); err != nil {
		s.internal(w, r, err)
		return
	}
	writeJSON(w, http.StatusCreated, toOrgDTO(*org, domain.RoleOwner))
}

// orgMembership loads the caller's membership in the path's org, writing forbidden when
// there is none.
func (s *Server) orgMembership(w http.ResponseWriter, r *http.Request) (*domain.OrgMembership, bool) {
	m, err := s.store.GetOrgMembership(r.Context(), chi.URLParam(r, "orgId"), claimsFrom(r).UserID())
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusForbidden, CodeForbidden, "not a member of this organization")
		return nil, false
	} else if err != nil {
		s.internal(w, r, err)
		return nil, false
	}
	return m, true
}

// handleListMembers is GET /v1/orgs/{orgId}/members.
func (s *Server) handleListMembers(w http.ResponseWriter, r *http.Request) {
	m, ok := s.orgMembership(w, r)
	if !ok {
		return
	}
	if !m.Role.CanAdmin() {
		writeError(w, http.StatusForbidden, CodeForbidden, "only organization owners and admins can list this")
		return
	}
	members, err := s.store.ListOrgMembers(r.Context(), m.OrgID)
	if err != nil {
		s.storeError(w, r, err, "organization not found", "conflict")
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

// handleAcceptInvitation is POST /v1/invitations/accept. The invitation is bound to the
// address it was sent to: only a user signed in with that verified email can accept it.
// It adds the user to the invitation's workspace and, when missing, to its org; it never
// lowers an existing role. Accepting again by the same user returns the workspace.
func (s *Server) handleAcceptInvitation(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Token string `json:"token"`
	}
	if !decodeJSON(w, r, &req) {
		return
	}
	if req.Token == "" {
		writeError(w, http.StatusBadRequest, CodeBadRequest, "token is required")
		return
	}
	ctx := r.Context()
	inv, err := s.store.GetInvitationByTokenHash(ctx, crypto.HashToken(req.Token))
	if err == nil && (inv.RevokedAt != nil || inv.DeclinedAt != nil || inv.WorkspaceID == "") {
		err = store.ErrNotFound
	}
	if err != nil {
		s.storeError(w, r, err, "invitation not found", "conflict")
		return
	}
	user, err := s.store.GetUser(ctx, claimsFrom(r).UserID())
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusUnauthorized, CodeUnauthorized, "account no longer exists")
		return
	} else if err != nil {
		s.internal(w, r, err)
		return
	}
	s.acceptInvitation(w, r, inv, user)
}

// acceptInvitation joins user to inv's workspace (and its org when missing), never lowering
// a role, and marks inv accepted. It is shared by the token and the by-id routes.
func (s *Server) acceptInvitation(w http.ResponseWriter, r *http.Request, inv *domain.Invitation, user *domain.User) {
	ctx := r.Context()
	now := s.now()
	if inv.AcceptedAt != nil && (inv.AcceptedBy == nil || *inv.AcceptedBy != user.ID) {
		writeError(w, http.StatusConflict, CodeConflict, "invitation already accepted")
		return
	}
	if inv.AcceptedAt == nil && !now.Before(inv.ExpiresAt) {
		writeError(w, http.StatusNotFound, CodeNotFound, "invitation has expired")
		return
	}
	if !strings.EqualFold(user.Email, inv.Email) {
		writeError(w, http.StatusForbidden, CodeForbidden, "this invitation was sent to a different email address")
		return
	}
	ws, err := s.store.GetWorkspace(ctx, inv.WorkspaceID)
	if err != nil {
		s.storeError(w, r, err, "workspace not found", "conflict")
		return
	}

	if _, err := s.store.GetOrgMembership(ctx, ws.OrgID, user.ID); errors.Is(err, store.ErrNotFound) {
		orgRole := domain.RoleMember
		if inv.Role == domain.RoleGuest {
			orgRole = domain.RoleGuest
		}
		if err := s.store.PutOrgMembership(ctx, &domain.OrgMembership{OrgID: ws.OrgID, UserID: user.ID, Role: orgRole, CreatedAt: now}); err != nil {
			s.internal(w, r, err)
			return
		}
	} else if err != nil {
		s.internal(w, r, err)
		return
	}
	role := inv.Role
	if existing, err := s.store.GetWorkspaceMembership(ctx, ws.ID, user.ID); err == nil {
		role = existing.Role
	} else if errors.Is(err, store.ErrNotFound) {
		if err := s.store.PutWorkspaceMembership(ctx, &domain.WorkspaceMembership{WorkspaceID: ws.ID, UserID: user.ID,
			Role: role, CreatedAt: now}); err != nil {
			s.internal(w, r, err)
			return
		}
	} else {
		s.internal(w, r, err)
		return
	}
	if inv.AcceptedAt == nil {
		inv.AcceptedAt = &now
		inv.AcceptedBy = &user.ID
		if err := s.store.UpdateInvitation(ctx, inv); err != nil {
			s.internal(w, r, err)
			return
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"workspace": toWorkspaceDTO(*ws, role)})
}

// handleListAgents is GET /v1/orgs/{orgId}/agents.
func (s *Server) handleListAgents(w http.ResponseWriter, r *http.Request) {
	m, ok := s.orgMembership(w, r)
	if !ok {
		return
	}
	if !m.Role.CanAdmin() {
		writeError(w, http.StatusForbidden, CodeForbidden, "only organization owners and admins can list this")
		return
	}
	agents, err := s.store.ListAgents(r.Context(), m.OrgID)
	if err != nil {
		s.internal(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"agents": agents})
}

// handleCreateAgent is POST /v1/orgs/{orgId}/agents. Requires owner or admin.
func (s *Server) handleCreateAgent(w http.ResponseWriter, r *http.Request) {
	m, ok := s.orgMembership(w, r)
	if !ok {
		return
	}
	if !m.Role.CanAdmin() {
		writeError(w, http.StatusForbidden, CodeForbidden, "only owners and admins can create agents")
		return
	}
	var req struct {
		Name         string  `json:"name"`
		Initials     string  `json:"initials"`
		Provider     string  `json:"provider"`
		Model        string  `json:"model"`
		Label        *string `json:"label"`
		SystemPrompt *string `json:"systemPrompt"`
	}
	if !decodeJSON(w, r, &req) {
		return
	}
	req.Name, req.Provider, req.Model = strings.TrimSpace(req.Name), strings.TrimSpace(req.Provider), strings.TrimSpace(req.Model)
	switch {
	case req.Name == "" || len(req.Name) > 100:
		writeError(w, http.StatusBadRequest, CodeBadRequest, "name is required and must be at most 100 characters")
		return
	case req.Provider == "" || len(req.Provider) > 50:
		writeError(w, http.StatusBadRequest, CodeBadRequest, "provider is required and must be at most 50 characters")
		return
	case req.Model == "" || len(req.Model) > 100:
		writeError(w, http.StatusBadRequest, CodeBadRequest, "model is required and must be at most 100 characters")
		return
	case len(req.Initials) > 3, req.Label != nil && len(*req.Label) > 100, req.SystemPrompt != nil && len(*req.SystemPrompt) > 20000:
		writeError(w, http.StatusBadRequest, CodeBadRequest, "initials, label or systemPrompt is too long")
		return
	}
	initials := strings.TrimSpace(req.Initials)
	if initials == "" {
		initials = initialsOf(req.Name)
	}
	id, err := crypto.RandomID("agt")
	if err != nil {
		s.internal(w, r, err)
		return
	}
	now := s.now()
	agent := &domain.Agent{ID: id, OrgID: m.OrgID, Name: req.Name, Initials: initials, Provider: req.Provider,
		Model: req.Model, Label: req.Label, SystemPrompt: req.SystemPrompt, CreatedBy: domain.Ptr(m.UserID),
		CreatedAt: now, UpdatedAt: now}
	if err := s.store.CreateAgent(r.Context(), agent); err != nil {
		s.storeError(w, r, err, "organization not found", "agent already exists")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"agent": agent})
}

// --- helpers ---------------------------------------------------------------------------

func jsonDecode(r *http.Request, dst any) error { return json.NewDecoder(r.Body).Decode(dst) }

func ptrIfNonEmpty(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}

// initialsOf takes the first letter of the first two words, upper-cased.
func initialsOf(name string) string {
	var out []rune
	for _, word := range strings.Fields(name) {
		for _, r := range word {
			out = append(out, unicode.ToUpper(r))
			break
		}
		if len(out) == 2 {
			break
		}
	}
	if len(out) == 0 {
		return "?"
	}
	return string(out)
}

var slugFold = strings.NewReplacer("á", "a", "é", "e", "í", "i", "ó", "o", "ú", "u", "ü", "u", "ñ", "n")

// slugify lower-cases, folds common accents and joins alphanumeric runs with dashes.
// slugAttempt is base for the first attempt and base-N after that.
func slugAttempt(base string, attempt int) string {
	if attempt > 1 {
		return fmt.Sprintf("%s-%d", base, attempt)
	}
	return base
}

func slugify(name string) string {
	var b strings.Builder
	dash := false
	for _, r := range slugFold.Replace(strings.ToLower(name)) {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
			dash = false
		} else if b.Len() > 0 && !dash {
			b.WriteByte('-')
			dash = true
		}
		if b.Len() >= 48 {
			break
		}
	}
	slug := strings.Trim(b.String(), "-")
	if slug == "" {
		return "org"
	}
	return slug
}

func validEmail(email string) bool {
	if len(email) > 254 || strings.ContainsAny(email, " \t\r\n") {
		return false
	}
	local, domainPart, ok := strings.Cut(email, "@")
	return ok && local != "" && strings.Contains(domainPart, ".") && !strings.Contains(domainPart, "@")
}
