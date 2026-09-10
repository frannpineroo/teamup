package handlers

import (
	"database/sql"
	"encoding/json"
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/rs/zerolog/log"
)

type AgentsHandler struct {
	db *sql.DB
}

func NewAgentsHandler(db *sql.DB) *AgentsHandler {
	return &AgentsHandler{db: db}
}

type AgentResponse struct {
	ID          string                 `json:"id"`
	WorkspaceID string                 `json:"workspaceId"`
	Name        string                 `json:"name"`
	Provider    string                 `json:"provider"`
	Model       string                 `json:"model"`
	Label       *string                `json:"label"`
	Config      map[string]interface{} `json:"config"`
}

func (h *AgentsHandler) HandleListAgents(w http.ResponseWriter, r *http.Request) {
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

	// Get agents for all workspaces in this org
	rows, err := h.db.QueryContext(r.Context(), `
		SELECT a.id, a.workspace_id, a.name, a.provider, a.model, a.label, a.config
		FROM agents a
		JOIN workspaces w ON a.workspace_id = w.id
		WHERE w.org_id = $1
		ORDER BY a.created_at DESC
	`, orgID)
	
	if err != nil {
		log.Error().Err(err).Msg("Failed to list agents")
		writeError(w, http.StatusInternalServerError, "internal_error", "Failed to list agents")
		return
	}
	defer rows.Close()

	agents := []AgentResponse{}
	for rows.Next() {
		var a AgentResponse
		var configJSON []byte
		if err := rows.Scan(&a.ID, &a.WorkspaceID, &a.Name, &a.Provider, &a.Model, &a.Label, &configJSON); err != nil {
			log.Error().Err(err).Msg("Failed to scan agent")
			continue
		}
		json.Unmarshal(configJSON, &a.Config)
		agents = append(agents, a)
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{
		"agents": agents,
	})
}

type CreateAgentRequest struct {
	WorkspaceID string                 `json:"workspaceId"`
	Name        string                 `json:"name"`
	Provider    string                 `json:"provider"`
	Model       string                 `json:"model"`
	Label       *string                `json:"label"`
	Config      map[string]interface{} `json:"config"`
}

func (h *AgentsHandler) HandleCreateAgent(w http.ResponseWriter, r *http.Request) {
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
		writeError(w, http.StatusForbidden, "forbidden", "Only owners and admins can create agents")
		return
	}

	var req CreateAgentRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_request", "Invalid request body")
		return
	}

	if req.Name == "" || req.Provider == "" || req.Model == "" || req.WorkspaceID == "" {
		writeError(w, http.StatusBadRequest, "validation_failed", "Name, provider, model, and workspaceId are required")
		return
	}

	// Verify workspace belongs to org
	var wsOrgID string
	err = h.db.QueryRowContext(r.Context(), `
		SELECT org_id FROM workspaces WHERE id = $1
	`, req.WorkspaceID).Scan(&wsOrgID)
	
	if err == sql.ErrNoRows {
		writeError(w, http.StatusNotFound, "workspace_not_found", "Workspace not found")
		return
	} else if err != nil {
		log.Error().Err(err).Msg("Failed to check workspace")
		writeError(w, http.StatusInternalServerError, "internal_error", "Failed to check workspace")
		return
	}

	if wsOrgID != orgID {
		writeError(w, http.StatusForbidden, "forbidden", "Workspace does not belong to this organization")
		return
	}

	// Create agent
	configJSON, _ := json.Marshal(req.Config)
	if configJSON == nil {
		configJSON = []byte("{}")
	}

	var agent AgentResponse
	err = h.db.QueryRowContext(r.Context(), `
		INSERT INTO agents (workspace_id, name, provider, model, label, config)
		VALUES ($1, $2, $3, $4, $5, $6)
		RETURNING id, workspace_id, name, provider, model, label, config
	`, req.WorkspaceID, req.Name, req.Provider, req.Model, req.Label, configJSON).Scan(
		&agent.ID, &agent.WorkspaceID, &agent.Name, &agent.Provider, &agent.Model, &agent.Label, &configJSON,
	)
	
	if err != nil {
		log.Error().Err(err).Msg("Failed to create agent")
		writeError(w, http.StatusInternalServerError, "internal_error", "Failed to create agent")
		return
	}

	json.Unmarshal(configJSON, &agent.Config)

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)
	json.NewEncoder(w).Encode(agent)
}
