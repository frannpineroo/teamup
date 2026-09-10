package handlers

import (
	"database/sql"
	"encoding/json"
	"net/http"

	"github.com/rs/zerolog/log"
)

type IdentityHandler struct {
	db *sql.DB
}

func NewIdentityHandler(db *sql.DB) *IdentityHandler {
	return &IdentityHandler{db: db}
}

type MeResponse struct {
	ID        string   `json:"id"`
	Email     string   `json:"email"`
	Name      string   `json:"name"`
	AvatarURL *string  `json:"avatarUrl"`
	Orgs      []string `json:"orgs"`
}

func (h *IdentityHandler) HandleGetMe(w http.ResponseWriter, r *http.Request) {
	userID := r.Context().Value("userID").(string)
	
	var resp MeResponse
	err := h.db.QueryRowContext(r.Context(), `
		SELECT id, email, name, avatar_url
		FROM users
		WHERE id = $1
	`, userID).Scan(&resp.ID, &resp.Email, &resp.Name, &resp.AvatarURL)
	
	if err != nil {
		log.Error().Err(err).Msg("Failed to get user")
		writeError(w, http.StatusInternalServerError, "internal_error", "Failed to get user")
		return
	}

	// Get user's orgs
	rows, err := h.db.QueryContext(r.Context(), `
		SELECT org_id FROM org_members WHERE user_id = $1
	`, userID)
	if err != nil {
		log.Error().Err(err).Msg("Failed to get orgs")
	} else {
		defer rows.Close()
		for rows.Next() {
			var orgID string
			if err := rows.Scan(&orgID); err == nil {
				resp.Orgs = append(resp.Orgs, orgID)
			}
		}
	}
	
	if resp.Orgs == nil {
		resp.Orgs = []string{}
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(resp)
}
