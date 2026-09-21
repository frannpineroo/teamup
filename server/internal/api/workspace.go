package api

import (
	"errors"
	"net/http"
	"strconv"

	"github.com/go-chi/chi/v5"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/ops"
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

func (s *Server) handleListOps(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	viewerID, ok := s.workspaceAccess(w, r, id)
	if !ok {
		return
	}
	since, _ := strconv.ParseInt(r.URL.Query().Get("since"), 10, 64)
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if limit <= 0 {
		limit = 500
	}
	if limit > 2000 {
		limit = 2000
	}
	visible, hasMore, err := ops.CollectVisible(r.Context(), s.store, id, viewerID, since, limit)
	if err != nil {
		s.internal(w, r, err)
		return
	}
	head, err := s.store.HeadSeq(r.Context(), id)
	if err != nil {
		s.internal(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ops": visible, "seq": head, "hasMore": hasMore})
}

type mutationsRequest struct {
	ClientID string      `json:"clientId"`
	Ops      []domain.Op `json:"ops"`
}

func (s *Server) handleMutations(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	viewerID, ok := s.workspaceAccess(w, r, id)
	if !ok {
		return
	}
	var req mutationsRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	if req.ClientID == "" {
		writeError(w, http.StatusBadRequest, CodeBadRequest, "clientId is required")
		return
	}
	if !s.mutationLimit.Allow(viewerID+"/"+id, len(req.Ops), s.now()) {
		writeError(w, http.StatusTooManyRequests, CodeRateLimited, "too many ops")
		return
	}
	applied, seq, err := ops.ApplyBatch(r.Context(), s.store, id, viewerID, domain.ActorUser, req.ClientID, req.Ops)
	if err != nil {
		s.opsError(w, r, err)
		return
	}
	if s.hub != nil {
		s.hub.Broadcast(id, applied)
	}
	writeJSON(w, http.StatusOK, map[string]any{"applied": applied, "seq": seq})
}

func (s *Server) opsError(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, ops.ErrNotMember), errors.Is(err, ops.ErrForbidden):
		writeError(w, http.StatusForbidden, CodeForbidden, err.Error())
	case errors.Is(err, ops.ErrInvalid):
		writeError(w, http.StatusBadRequest, CodeBadRequest, err.Error())
	case errors.Is(err, store.ErrNotFound):
		writeError(w, http.StatusNotFound, CodeNotFound, "workspace not found")
	default:
		s.internal(w, r, err)
	}
}
