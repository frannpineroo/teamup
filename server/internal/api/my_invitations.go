package api

import (
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/store"
)

// handleMyInvitations is GET /v1/invitations/mine: the live invitations to the caller's
// email, newest first.
func (s *Server) handleMyInvitations(w http.ResponseWriter, r *http.Request) {
	user, ok := s.currentUser(w, r)
	if !ok {
		return
	}
	ctx := r.Context()
	list, err := s.store.ListInvitationsForEmail(ctx, user.Email, s.now())
	if err != nil {
		s.internal(w, r, err)
		return
	}
	type ref struct {
		ID   string `json:"id"`
		Name string `json:"name"`
	}
	type mineDTO struct {
		ID        string         `json:"id"`
		Workspace ref            `json:"workspace"`
		Role      domain.OrgRole `json:"role"`
		InvitedBy ref            `json:"invitedBy"`
		CreatedAt time.Time      `json:"createdAt"`
		ExpiresAt time.Time      `json:"expiresAt"`
	}
	out := make([]mineDTO, 0, len(list))
	for _, inv := range list {
		ws, err := s.store.GetWorkspace(ctx, inv.WorkspaceID)
		if errors.Is(err, store.ErrNotFound) {
			continue
		} else if err != nil {
			s.internal(w, r, err)
			return
		}
		inviter := ref{ID: inv.InvitedBy}
		if u, err := s.store.GetUser(ctx, inv.InvitedBy); err == nil {
			inviter.Name = u.Name
		} else if !errors.Is(err, store.ErrNotFound) {
			s.internal(w, r, err)
			return
		}
		out = append(out, mineDTO{ID: inv.ID, Workspace: ref{ID: ws.ID, Name: ws.Name}, Role: inv.Role,
			InvitedBy: inviter, CreatedAt: inv.CreatedAt, ExpiresAt: inv.ExpiresAt})
	}
	writeJSON(w, http.StatusOK, map[string]any{"invitations": out})
}

// handleAcceptInvitationByID is POST /v1/invitations/{invitationId}/accept: the same as
// accepting by token, for an invitation to the caller's email.
func (s *Server) handleAcceptInvitationByID(w http.ResponseWriter, r *http.Request) {
	inv, user, ok := s.myInvitation(w, r)
	if !ok {
		return
	}
	if inv.RevokedAt != nil || inv.DeclinedAt != nil || (inv.AcceptedAt == nil && !s.now().Before(inv.ExpiresAt)) {
		writeError(w, http.StatusNotFound, CodeNotFound, "invitation not found")
		return
	}
	s.acceptInvitation(w, r, inv, user)
}

// handleDeclineInvitation is POST /v1/invitations/{invitationId}/decline.
func (s *Server) handleDeclineInvitation(w http.ResponseWriter, r *http.Request) {
	inv, _, ok := s.myInvitation(w, r)
	if !ok {
		return
	}
	now := s.now()
	if !now.Before(inv.ExpiresAt) {
		writeError(w, http.StatusNotFound, CodeNotFound, "invitation not found")
		return
	}
	if err := s.store.DeclineInvitation(r.Context(), inv.ID, now); err != nil {
		s.storeError(w, r, err, "invitation not found", "conflict")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// myInvitation loads {invitationId} and the caller: not_found for an unknown invitation or
// one without a workspace, forbidden when it was sent to another email.
func (s *Server) myInvitation(w http.ResponseWriter, r *http.Request) (*domain.Invitation, *domain.User, bool) {
	user, ok := s.currentUser(w, r)
	if !ok {
		return nil, nil, false
	}
	inv, err := s.store.GetInvitation(r.Context(), chi.URLParam(r, "invitationId"))
	if err == nil && inv.WorkspaceID == "" {
		err = store.ErrNotFound
	}
	if err != nil {
		s.storeError(w, r, err, "invitation not found", "conflict")
		return nil, nil, false
	}
	if !strings.EqualFold(user.Email, inv.Email) {
		writeError(w, http.StatusForbidden, CodeForbidden, "this invitation was sent to a different email address")
		return nil, nil, false
	}
	return inv, user, true
}

// currentUser is the signed-in user; unauthorized when the account no longer exists.
func (s *Server) currentUser(w http.ResponseWriter, r *http.Request) (*domain.User, bool) {
	user, err := s.store.GetUser(r.Context(), claimsFrom(r).UserID())
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusUnauthorized, CodeUnauthorized, "account no longer exists")
		return nil, false
	} else if err != nil {
		s.internal(w, r, err)
		return nil, false
	}
	return user, true
}
