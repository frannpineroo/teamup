package handlers

import (
	"database/sql"
	"encoding/json"
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/rs/zerolog/log"
)

type OrgsHandler struct {
	db *sql.DB
}

func NewOrgsHandler(db *sql.DB) *OrgsHandler {
	return &OrgsHandler{db: db}
}

type CreateOrgRequest struct {
	Slug string `json:"slug"`
	Name string `json:"name"`
}

type OrgResponse struct {
	ID          string `json:"id"`
	Slug        string `json:"slug"`
	Name        string `json:"name"`
	AvatarURL   *string `json:"avatarUrl"`
	LicenseKind string `json:"licenseKind"`
}

func (h *OrgsHandler) HandleCreateOrg(w http.ResponseWriter, r *http.Request) {
	userID := r.Context().Value("userID").(string)
	
	var req CreateOrgRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_request", "Invalid request body")
		return
	}

	if req.Slug == "" || req.Name == "" {
		writeError(w, http.StatusBadRequest, "validation_failed", "Slug and name are required")
		return
	}

	// Create org
	var org OrgResponse
	err := h.db.QueryRowContext(r.Context(), `
		INSERT INTO orgs (slug, name, license_kind)
		VALUES ($1, $2, 'standard')
		RETURNING id, slug, name, avatar_url, license_kind
	`, req.Slug, req.Name).Scan(&org.ID, &org.Slug, &org.Name, &org.AvatarURL, &org.LicenseKind)
	
	if err != nil {
		log.Error().Err(err).Msg("Failed to create org")
		writeError(w, http.StatusInternalServerError, "internal_error", "Failed to create organization")
		return
	}

	// Add creator as owner
	_, err = h.db.ExecContext(r.Context(), `
		INSERT INTO org_members (org_id, user_id, role)
		VALUES ($1, $2, 'owner')
	`, org.ID, userID)
	
	if err != nil {
		log.Error().Err(err).Msg("Failed to add org owner")
		// Cleanup
		h.db.ExecContext(r.Context(), "DELETE FROM orgs WHERE id = $1", org.ID)
		writeError(w, http.StatusInternalServerError, "internal_error", "Failed to create organization")
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)
	json.NewEncoder(w).Encode(org)
}

type OrgMemberResponse struct {
	UserID   string `json:"userId"`
	Name     string `json:"name"`
	Email    string `json:"email"`
	Role     string `json:"role"`
	JoinedAt string `json:"joinedAt"`
}

func (h *OrgsHandler) HandleListMembers(w http.ResponseWriter, r *http.Request) {
	orgID := chi.URLParam(r, "orgId")
	userID := r.Context().Value("userID").(string)
	
	// Check if user is member
	var role string
	err := h.db.QueryRowContext(r.Context(), `
		SELECT role FROM org_members WHERE org_id = $1 AND user_id = $2
	`, orgID, userID).Scan(&role)
	
	if err == sql.ErrNoRows {
		writeError(w, http.StatusForbidden, "forbidden", "Not a member of this organization")
		return
	} else if err != nil {
		log.Error().Err(err).Msg("Failed to check membership")
		writeError(w, http.StatusInternalServerError, "internal_error", "Failed to check membership")
		return
	}

	// Get members
	rows, err := h.db.QueryContext(r.Context(), `
		SELECT u.id, u.name, u.email, om.role, om.joined_at
		FROM org_members om
		JOIN users u ON om.user_id = u.id
		WHERE om.org_id = $1
		ORDER BY om.joined_at DESC
	`, orgID)
	
	if err != nil {
		log.Error().Err(err).Msg("Failed to list members")
		writeError(w, http.StatusInternalServerError, "internal_error", "Failed to list members")
		return
	}
	defer rows.Close()

	members := []OrgMemberResponse{}
	for rows.Next() {
		var m OrgMemberResponse
		if err := rows.Scan(&m.UserID, &m.Name, &m.Email, &m.Role, &m.JoinedAt); err != nil {
			log.Error().Err(err).Msg("Failed to scan member")
			continue
		}
		members = append(members, m)
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{
		"members": members,
	})
}

type CreateInvitationRequest struct {
	Email string `json:"email"`
	Role  string `json:"role"`
}

type InvitationResponse struct {
	ID     string `json:"id"`
	Email  string `json:"email"`
	Role   string `json:"role"`
	Status string `json:"status"`
}

func (h *OrgsHandler) HandleCreateInvitation(w http.ResponseWriter, r *http.Request) {
	orgID := chi.URLParam(r, "orgId")
	userID := r.Context().Value("userID").(string)
	
	// Check if user is owner/admin
	var role string
	err := h.db.QueryRowContext(r.Context(), `
		SELECT role FROM org_members WHERE org_id = $1 AND user_id = $2
	`, orgID, userID).Scan(&role)
	
	if err == sql.ErrNoRows {
		writeError(w, http.StatusForbidden, "forbidden", "Not a member of this organization")
		return
	} else if err != nil {
		log.Error().Err(err).Msg("Failed to check membership")
		writeError(w, http.StatusInternalServerError, "internal_error", "Failed to check membership")
		return
	}

	if role != "owner" && role != "admin" {
		writeError(w, http.StatusForbidden, "forbidden", "Only owners and admins can invite")
		return
	}

	var req CreateInvitationRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_request", "Invalid request body")
		return
	}

	if req.Email == "" {
		writeError(w, http.StatusBadRequest, "validation_failed", "Email is required")
		return
	}

	if req.Role == "" {
		req.Role = "member"
	}

	// For simplicity, just add the user directly if they exist
	// In production, this would create an invitation token
	var inviteeID string
	err = h.db.QueryRowContext(r.Context(), `
		SELECT id FROM users WHERE email = $1
	`, req.Email).Scan(&inviteeID)
	
	if err == sql.ErrNoRows {
		writeError(w, http.StatusNotFound, "user_not_found", "User not found")
		return
	} else if err != nil {
		log.Error().Err(err).Msg("Failed to find user")
		writeError(w, http.StatusInternalServerError, "internal_error", "Failed to find user")
		return
	}

	// Add to org
	_, err = h.db.ExecContext(r.Context(), `
		INSERT INTO org_members (org_id, user_id, role, invited_by)
		VALUES ($1, $2, $3, $4)
		ON CONFLICT (org_id, user_id) DO NOTHING
	`, orgID, inviteeID, req.Role, userID)
	
	if err != nil {
		log.Error().Err(err).Msg("Failed to add member")
		writeError(w, http.StatusInternalServerError, "internal_error", "Failed to add member")
		return
	}

	resp := InvitationResponse{
		ID:     inviteeID,
		Email:  req.Email,
		Role:   req.Role,
		Status: "accepted",
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)
	json.NewEncoder(w).Encode(resp)
}
