package api

import (
	"context"
	"net/http"

	"github.com/coder/websocket"
	"github.com/go-chi/chi/v5"
)

func (s *Server) handleStream(w http.ResponseWriter, r *http.Request) {
	token := r.URL.Query().Get("accessToken")
	if token == "" {
		writeError(w, http.StatusUnauthorized, CodeUnauthorized, "missing access token")
		return
	}
	claims, err := s.tokens.Verify(token)
	if err != nil {
		writeError(w, http.StatusUnauthorized, CodeUnauthorized, "invalid or expired access token")
		return
	}
	r = r.WithContext(context.WithValue(r.Context(), claimsKey, claims))
	id := chi.URLParam(r, "id")
	viewerID, ok := s.workspaceAccess(w, r, id)
	if !ok {
		return
	}
	// Browsers attach an Origin header; only the configured CORS origins (and same-origin)
	// may open the stream. Native clients send no Origin and are not affected.
	c, err := websocket.Accept(w, r, &websocket.AcceptOptions{OriginPatterns: s.cfg.CORSOrigins})
	if err != nil {
		return
	}
	defer c.CloseNow()
	_ = s.hub.Run(r.Context(), c, id, viewerID)
}
