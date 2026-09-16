package api

import (
	"errors"
	"net/http"

	"github.com/go-chi/chi/v5"

	"github.com/frannpineroo/teamup/server/internal/store"
)

func (s *Server) workspaceAccess(w http.ResponseWriter, r *http.Request, workspaceID string) (viewerID string, ok bool) {
	viewerID = claimsFrom(r).UserID()
	_, err := s.store.GetWorkspace(r.Context(), workspaceID)
	if err != nil {
		s.storeError(w, r, err, "workspace not found", "")
		return "", false
	}
	if _, err := s.store.GetWorkspaceMembership(r.Context(), workspaceID, viewerID); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusForbidden, CodeForbidden, "not a member of this workspace")
			return "", false
		}
		s.internal(w, r, err)
		return "", false
	}
	return viewerID, true
}

func (s *Server) handleSnapshot(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	viewerID, ok := s.workspaceAccess(w, r, id)
	if !ok {
		return
	}
	snap, err := s.store.Snapshot(r.Context(), id, viewerID)
	if err != nil {
		s.internal(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, snap)
}
