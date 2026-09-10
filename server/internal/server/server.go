package server

import (
	"database/sql"
	"encoding/json"
	"net/http"
	"time"

	"github.com/frannpineroo/monedapp/server/internal/config"
	"github.com/frannpineroo/monedapp/server/internal/handlers"
	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/go-chi/cors"
)

type Server struct {
	config *config.Config
	router chi.Router
	db     *sql.DB
}

func New(cfg *config.Config, db *sql.DB) *Server {
	s := &Server{
		config: cfg,
		router: chi.NewRouter(),
		db:     db,
	}
	
	s.routes()
	return s
}

func (s *Server) routes() {
	s.router.Use(middleware.RequestID)
	s.router.Use(middleware.RealIP)
	s.router.Use(middleware.Logger)
	s.router.Use(middleware.Recoverer)
	s.router.Use(middleware.Timeout(60 * time.Second))
	
	s.router.Use(cors.Handler(cors.Options{
		AllowedOrigins:   s.config.AllowedOrigins,
		AllowedMethods:   []string{"GET", "POST", "PUT", "DELETE", "OPTIONS"},
		AllowedHeaders:   []string{"Accept", "Authorization", "Content-Type"},
		AllowCredentials: true,
		MaxAge:           300,
	}))
	
	s.router.Get("/health", s.handleHealth)
	
	// Handlers
	authHandler := handlers.NewAuthHandler(
		s.config.JWTSecret,
		s.config.GitHubClientID,
		s.config.GitHubSecret,
		s.config.GoogleClientID,
		s.config.GoogleSecret,
		s.db,
	)
	identityHandler := handlers.NewIdentityHandler(s.db)
	orgsHandler := handlers.NewOrgsHandler(s.db)
	agentsHandler := handlers.NewAgentsHandler(s.db)
	
	s.router.Route("/v1", func(r chi.Router) {
		// Auth routes (public)
		r.Route("/auth", func(r chi.Router) {
			r.Post("/{provider}/start", authHandler.HandleStart)
			r.Post("/{provider}/callback", authHandler.HandleCallback)
			r.Post("/refresh", authHandler.HandleRefresh)
			
			// Protected
			r.Group(func(r chi.Router) {
				r.Use(authHandler.AuthMiddleware)
				r.Post("/logout", authHandler.HandleLogout)
			})
		})
		
		// Protected routes
		r.Group(func(r chi.Router) {
			r.Use(authHandler.AuthMiddleware)
			
			// Identity
			r.Get("/me", identityHandler.HandleGetMe)
			
			// Organizations
			r.Post("/orgs", orgsHandler.HandleCreateOrg)
			r.Get("/orgs/{orgId}/members", orgsHandler.HandleListMembers)
			r.Post("/orgs/{orgId}/invitations", orgsHandler.HandleCreateInvitation)
			
			// Agents
			r.Get("/orgs/{orgId}/agents", agentsHandler.HandleListAgents)
			r.Post("/orgs/{orgId}/agents", agentsHandler.HandleCreateAgent)
		})
	})
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	s.router.ServeHTTP(w, r)
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	resp := map[string]string{
		"status":  "ok",
		"version": "0.1.0",
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	json.NewEncoder(w).Encode(resp)
}
