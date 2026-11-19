// Package api is the HTTP surface described by shared/api.md: the OAuth broker, identity
// and tenancy. Workspace snapshot is served here; mutations and the stream land in later cortes.
package api

import (
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"

	"github.com/frannpineroo/teamup/server/internal/auth"
	"github.com/frannpineroo/teamup/server/internal/config"
	"github.com/frannpineroo/teamup/server/internal/crypto"
	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/mail"
	"github.com/frannpineroo/teamup/server/internal/store"
	"github.com/frannpineroo/teamup/server/internal/ws"
)

// Deps are the collaborators the API needs. Providers is keyed by provider name; a
// provider missing from the map is reported as not configured.
type Deps struct {
	Config    *config.Config
	Store     store.Store
	Tokens    *auth.TokenIssuer
	Cipher    *crypto.Cipher
	Providers map[domain.Provider]auth.Provider
	Logger    *slog.Logger
	Hub       *ws.Hub
	// OnApplied, when set, becomes the hub's OnApplied: it sees every committed batch.
	OnApplied func(workspaceID string, applied []domain.Op)
	// SummariesEnabled is true when the AI summaries feature runs on this server.
	SummariesEnabled bool
	// OnSummariesRead, when set, is called when a project's summaries are read and it has
	// no team summary yet. Nil is fine.
	OnSummariesRead func(workspaceID string)
	// Mailer sends sign-in codes and invitations; nil logs them.
	Mailer mail.Mailer
	// Now is the clock; tests replace it to move past TTLs.
	Now func() time.Time
}

type Server struct {
	cfg             *config.Config
	store           store.Store
	tokens          *auth.TokenIssuer
	cipher          *crypto.Cipher
	providers       map[domain.Provider]auth.Provider
	log             *slog.Logger
	now             func() time.Time
	hub             *ws.Hub
	mailer          mail.Mailer
	summaries       bool
	onSummariesRead func(workspaceID string)
	// mutationLimit applies the per-connection ops limit to POST /mutations, keyed by
	// user and workspace.
	mutationLimit *ws.Limiter
}

func New(d Deps) (*Server, error) {
	if d.Config == nil || d.Store == nil || d.Tokens == nil || d.Cipher == nil {
		return nil, errors.New("api: Config, Store, Tokens and Cipher are required")
	}
	s := &Server{
		cfg:             d.Config,
		store:           d.Store,
		tokens:          d.Tokens,
		cipher:          d.Cipher,
		providers:       d.Providers,
		log:             d.Logger,
		now:             d.Now,
		hub:             d.Hub,
		mailer:          d.Mailer,
		summaries:       d.SummariesEnabled,
		onSummariesRead: d.OnSummariesRead,

		mutationLimit: ws.NewLimiter(ws.OpsPerSecond),
	}
	if s.providers == nil {
		s.providers = map[domain.Provider]auth.Provider{}
	}
	if s.log == nil {
		s.log = slog.Default()
	}
	if s.now == nil {
		s.now = func() time.Time { return time.Now().UTC() }
	}
	if s.mailer == nil {
		s.mailer = mail.LogMailer{Log: s.log}
	}
	if s.hub == nil {
		s.hub = ws.New(d.Store)
	}
	if d.OnApplied != nil {
		s.hub.OnApplied = d.OnApplied
	}
	return s, nil
}

// ProvidersFromConfig builds the real OAuth providers that have credentials. Each one
// redirects back to this server's own callback, which is the confidential half of the
// broker; the desktop's loopback redirect never reaches the provider.
func ProvidersFromConfig(cfg *config.Config) map[domain.Provider]auth.Provider {
	out := map[domain.Provider]auth.Provider{}
	if cfg.GitHub.Configured() {
		out[domain.ProviderGitHub] = auth.NewGitHubProvider(cfg.GitHub.ClientID, cfg.GitHub.ClientSecret,
			cfg.PublicURL+"/v1/auth/github/callback", nil)
	}
	if cfg.Google.Configured() {
		out[domain.ProviderGoogle] = auth.NewGoogleProvider(cfg.Google.ClientID, cfg.Google.ClientSecret,
			cfg.PublicURL+"/v1/auth/google/callback", nil)
	}
	return out
}

// Handler returns the routed HTTP handler.
func (s *Server) Handler() http.Handler {
	r := chi.NewRouter()
	r.Use(middleware.RequestID, s.recoverer, s.requestLog, cors(s.cfg.CORSOrigins), securityHeaders)
	r.NotFound(func(w http.ResponseWriter, _ *http.Request) {
		writeError(w, http.StatusNotFound, CodeNotFound, "route not found")
	})
	r.MethodNotAllowed(func(w http.ResponseWriter, _ *http.Request) {
		writeError(w, http.StatusMethodNotAllowed, CodeBadRequest, "method not allowed")
	})

	r.Get("/health", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	})

	r.Route("/v1", func(r chi.Router) {
		r.Get("/auth/methods", s.handleAuthMethods)
		r.Post("/auth/email/send", s.handleEmailSend)
		r.Get("/auth/{provider}/start", s.handleAuthStart)
		r.Get("/auth/{provider}/callback", s.handleAuthCallback)
		r.Post("/auth/token", s.handleAuthToken)
		r.Post("/auth/logout", s.handleAuthLogout)

		r.Get("/workspaces/{id}/stream", s.handleStream)

		r.Group(func(r chi.Router) {
			r.Use(s.authenticate)
			r.Get("/me", s.handleMe)
			r.Post("/orgs", s.handleCreateOrg)
			r.Get("/orgs/{orgId}/members", s.handleListMembers)
			r.Get("/orgs/{orgId}/agents", s.handleListAgents)
			r.Post("/orgs/{orgId}/agents", s.handleCreateAgent)
			r.Post("/invitations/accept", s.handleAcceptInvitation)
			r.Get("/invitations/mine", s.handleMyInvitations)
			r.Post("/invitations/{invitationId}/accept", s.handleAcceptInvitationByID)
			r.Post("/invitations/{invitationId}/decline", s.handleDeclineInvitation)
			r.Post("/workspaces", s.handleCreateWorkspace)
			r.Patch("/workspaces/{id}", s.handleUpdateWorkspace)
			r.Delete("/workspaces/{id}", s.handleDeleteWorkspace)
			r.Patch("/workspaces/{id}/members/{userId}", s.handleUpdateMember)
			r.Delete("/workspaces/{id}/members/{userId}", s.handleRemoveMember)
			r.Get("/workspaces/{id}/members", s.handleListWorkspaceMembers)
			r.Post("/workspaces/{id}/invitations", s.handleCreateWorkspaceInvitation)
			r.Get("/workspaces/{id}/invitations", s.handleListInvitations)
			r.Delete("/workspaces/{id}/invitations/{invitationId}", s.handleRevokeInvitation)
			r.Get("/workspaces/{id}/snapshot", s.handleSnapshot)
			r.Get("/workspaces/{id}/ops", s.handleListOps)
			r.Post("/workspaces/{id}/mutations", s.handleMutations)
			r.Get("/workspaces/{id}/summaries", s.handleSummaries)
			r.Get("/workspaces/{id}/summaries/team", s.handleTeamSummary)
			r.Get("/workspaces/{id}/summaries/branches/*", s.handleBranchSummary)
			r.Get("/workspaces/{id}/summaries/agents/{runId}", s.handleAgentSummary)
		})
	})

	return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		if strings.HasSuffix(req.URL.Path, "/stream") {
			r.ServeHTTP(w, req)
			return
		}
		http.TimeoutHandler(r, 30*time.Second, `{"error":{"code":"internal","message":"timeout"}}`).ServeHTTP(w, req)
	})
}
