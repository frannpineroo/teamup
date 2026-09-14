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
		org.Slug = base
		if attempt > 1 {
			org.Slug = fmt.Sprintf("%s-%d", base, attempt)
		}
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

// handleCreateInvitation is POST /v1/orgs/{orgId}/invitations. The raw token is returned
// exactly once and only its hash is stored. Admins cannot hand out the owner role.
func (s *Server) handleCreateInvitation(w http.ResponseWriter, r *http.Request) {
	m, ok := s.orgMembership(w, r)
	if !ok {
		return
	}
	if !m.Role.CanAdmin() {
		writeError(w, http.StatusForbidden, CodeForbidden, "only owners and admins can invite")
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
		if _, err := s.store.GetOrgMembership(ctx, m.OrgID, u.ID); err == nil {
			writeError(w, http.StatusConflict, CodeConflict, "that user is already a member")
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
	inv, err := s.store.GetPendingInvitation(ctx, m.OrgID, email)
	switch {
	case err == nil && now.Before(inv.ExpiresAt):
		writeError(w, http.StatusConflict, CodeConflict, "a pending invitation for that email already exists")
		return
	case err == nil:
		// An expired pending invitation would block the unique constraint forever, so it is
		// reissued with a fresh token instead.
		inv.Role = req.Role
		inv.TokenHash = crypto.HashToken(token)
		inv.ExpiresAt = now.Add(invitationTTL)
		err = s.store.UpdateInvitation(ctx, inv)
	case errors.Is(err, store.ErrNotFound):
		inv = &domain.Invitation{OrgID: m.OrgID, Email: email, Role: req.Role, TokenHash: crypto.HashToken(token),
			InvitedBy: m.UserID, ExpiresAt: now.Add(invitationTTL), CreatedAt: now}
		if inv.ID, err = crypto.RandomID("inv"); err == nil {
			err = s.store.CreateInvitation(ctx, inv)
		}
	}
	if err != nil {
		s.storeError(w, r, err, "organization not found", "a pending invitation for that email already exists")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"invitation": inv, "token": token})
}

// handleAcceptInvitation is POST /v1/invitations/accept. The invitation is bound to the
// address it was sent to: only a user signed in with that verified email can accept it.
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
	if err != nil {
		s.storeError(w, r, err, "invitation not found", "conflict")
		return
	}
	now := s.now()
	if inv.AcceptedAt != nil {
		writeError(w, http.StatusConflict, CodeConflict, "invitation already accepted")
		return
	}
	if !now.Before(inv.ExpiresAt) {
		writeError(w, http.StatusNotFound, CodeNotFound, "invitation has expired")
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
	if !strings.EqualFold(user.Email, inv.Email) {
		writeError(w, http.StatusForbidden, CodeForbidden, "this invitation was sent to a different email address")
		return
	}
	org, err := s.store.GetOrg(ctx, inv.OrgID)
	if err != nil {
		s.storeError(w, r, err, "organization not found", "conflict")
		return
	}

	role := inv.Role
	existing, err := s.store.GetOrgMembership(ctx, org.ID, user.ID)
	switch {
	case err == nil:
		// Accepting never downgrades an existing membership.
		role = existing.Role
	case errors.Is(err, store.ErrNotFound):
		if err := s.store.PutOrgMembership(ctx, &domain.OrgMembership{OrgID: org.ID, UserID: user.ID, Role: role, CreatedAt: now}); err != nil {
			s.internal(w, r, err)
			return
		}
	default:
		s.internal(w, r, err)
		return
	}
	inv.AcceptedAt = &now
	inv.AcceptedBy = &user.ID
	if err := s.store.UpdateInvitation(ctx, inv); err != nil {
		s.internal(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"org": toOrgDTO(*org, ""), "role": role})
}

// handleListAgents is GET /v1/orgs/{orgId}/agents.
func (s *Server) handleListAgents(w http.ResponseWriter, r *http.Request) {
	m, ok := s.orgMembership(w, r)
	if !ok {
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
