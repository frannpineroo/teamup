package handlers

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/frannpineroo/monedapp/server/internal/auth"
	"github.com/go-chi/chi/v5"
	"github.com/rs/zerolog/log"
)

type AuthHandler struct {
	jwtManager *auth.JWTManager
	github     *auth.GitHubProvider
	google     *auth.GoogleProvider
	db         *sql.DB
}

func NewAuthHandler(jwtSecret string, githubID, githubSecret, googleID, googleSecret string, db *sql.DB) *AuthHandler {
	return &AuthHandler{
		jwtManager: auth.NewJWTManager(jwtSecret, 15*time.Minute),
		github:     auth.NewGitHubProvider(githubID, githubSecret),
		google:     auth.NewGoogleProvider(googleID, googleSecret),
		db:         db,
	}
}

type StartRequest struct {
	CodeChallenge string `json:"codeChallenge"`
	RedirectURI   string `json:"redirectUri"`
}

type StartResponse struct {
	AuthorizationURL string `json:"authorizationUrl"`
	State            string `json:"state"`
}

func (h *AuthHandler) HandleStart(w http.ResponseWriter, r *http.Request) {
	provider := chi.URLParam(r, "provider")
	
	var req StartRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_request", "Invalid request body")
		return
	}

	if err := auth.ValidateRedirectURI(req.RedirectURI); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_redirect_uri", err.Error())
		return
	}

	// Generate state (should store challenge + state in temp storage, simplified here)
	state := fmt.Sprintf("%d", time.Now().UnixNano())

	var authURL string
	switch provider {
	case "github":
		authURL = h.github.GetAuthorizationURL(req.RedirectURI, state, req.CodeChallenge)
	case "google":
		authURL = h.google.GetAuthorizationURL(req.RedirectURI, state, req.CodeChallenge)
	default:
		writeError(w, http.StatusBadRequest, "invalid_provider", "Provider must be github or google")
		return
	}

	resp := StartResponse{
		AuthorizationURL: authURL,
		State:            state,
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(resp)
}

type CallbackRequest struct {
	Code         string `json:"code"`
	CodeVerifier string `json:"codeVerifier"`
	RedirectURI  string `json:"redirectUri"`
}

type CallbackResponse struct {
	AccessToken  string      `json:"accessToken"`
	RefreshToken string      `json:"refreshToken"`
	ExpiresIn    int64       `json:"expiresIn"`
	User         interface{} `json:"user"`
}

func (h *AuthHandler) HandleCallback(w http.ResponseWriter, r *http.Request) {
	provider := chi.URLParam(r, "provider")
	
	var req CallbackRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_request", "Invalid request body")
		return
	}

	// Get provider
	var oauthProvider auth.OAuthProvider
	var providerName string
	switch provider {
	case "github":
		oauthProvider = h.github
		providerName = "github"
	case "google":
		oauthProvider = h.google
		providerName = "google"
	default:
		writeError(w, http.StatusBadRequest, "invalid_provider", "Provider must be github or google")
		return
	}

	// Exchange code for user info
	ctx := r.Context()
	providerUser, err := oauthProvider.ExchangeCode(ctx, req.Code, req.RedirectURI)
	if err != nil {
		log.Error().Err(err).Msg("Failed to exchange code")
		writeError(w, http.StatusUnauthorized, "oauth_error", "Failed to authenticate with provider")
		return
	}

	// Upsert user
	user, err := h.upsertUser(ctx, providerName, providerUser)
	if err != nil {
		log.Error().Err(err).Msg("Failed to upsert user")
		writeError(w, http.StatusInternalServerError, "internal_error", "Failed to create user")
		return
	}

	// Generate tokens
	accessToken, err := h.jwtManager.GenerateAccessToken(user.ID, user.Email, []string{})
	if err != nil {
		log.Error().Err(err).Msg("Failed to generate access token")
		writeError(w, http.StatusInternalServerError, "internal_error", "Failed to generate token")
		return
	}

	refreshToken, err := auth.GenerateRefreshToken()
	if err != nil {
		log.Error().Err(err).Msg("Failed to generate refresh token")
		writeError(w, http.StatusInternalServerError, "internal_error", "Failed to generate token")
		return
	}

	// Store session
	if err := h.createSession(ctx, user.ID, refreshToken); err != nil {
		log.Error().Err(err).Msg("Failed to create session")
		writeError(w, http.StatusInternalServerError, "internal_error", "Failed to create session")
		return
	}

	resp := CallbackResponse{
		AccessToken:  accessToken,
		RefreshToken: refreshToken,
		ExpiresIn:    900, // 15 minutes
		User: map[string]interface{}{
			"id":        user.ID,
			"email":     user.Email,
			"name":      user.Name,
			"avatarUrl": user.AvatarURL,
		},
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(resp)
}

type RefreshRequest struct {
	RefreshToken string `json:"refreshToken"`
}

func (h *AuthHandler) HandleRefresh(w http.ResponseWriter, r *http.Request) {
	var req RefreshRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_request", "Invalid request body")
		return
	}

	ctx := r.Context()
	
	// Validate refresh token
	session, user, err := h.validateRefreshToken(ctx, req.RefreshToken)
	if err != nil {
		writeError(w, http.StatusUnauthorized, "invalid_token", "Invalid or expired refresh token")
		return
	}

	// Generate new tokens (rotate refresh)
	accessToken, err := h.jwtManager.GenerateAccessToken(user.ID, user.Email, []string{})
	if err != nil {
		log.Error().Err(err).Msg("Failed to generate access token")
		writeError(w, http.StatusInternalServerError, "internal_error", "Failed to generate token")
		return
	}

	newRefreshToken, err := auth.GenerateRefreshToken()
	if err != nil {
		log.Error().Err(err).Msg("Failed to generate refresh token")
		writeError(w, http.StatusInternalServerError, "internal_error", "Failed to generate token")
		return
	}

	// Update session with new refresh token
	if err := h.rotateRefreshToken(ctx, session.ID, newRefreshToken); err != nil {
		log.Error().Err(err).Msg("Failed to rotate refresh token")
		writeError(w, http.StatusInternalServerError, "internal_error", "Failed to update session")
		return
	}

	resp := CallbackResponse{
		AccessToken:  accessToken,
		RefreshToken: newRefreshToken,
		ExpiresIn:    900,
		User: map[string]interface{}{
			"id":        user.ID,
			"email":     user.Email,
			"name":      user.Name,
			"avatarUrl": user.AvatarURL,
		},
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(resp)
}

func (h *AuthHandler) HandleLogout(w http.ResponseWriter, r *http.Request) {
	// Extract user from JWT (added by auth middleware)
	userID := r.Context().Value("userID").(string)
	
	ctx := r.Context()
	
	// Delete all sessions for this user
	_, err := h.db.ExecContext(ctx, "DELETE FROM sessions WHERE user_id = $1", userID)
	if err != nil {
		log.Error().Err(err).Msg("Failed to delete sessions")
		writeError(w, http.StatusInternalServerError, "internal_error", "Failed to logout")
		return
	}

	w.WriteHeader(http.StatusNoContent)
}

// Helper functions

type User struct {
	ID        string
	Email     string
	Name      string
	AvatarURL string
}

func (h *AuthHandler) upsertUser(ctx context.Context, provider string, pu *auth.ProviderUser) (*User, error) {
	// Check if user exists
	var user User
	err := h.db.QueryRowContext(ctx, `
		SELECT id, email, name, avatar_url
		FROM users
		WHERE provider = $1 AND provider_id = $2
	`, provider, pu.ProviderID).Scan(&user.ID, &user.Email, &user.Name, &user.AvatarURL)

	if err == sql.ErrNoRows {
		// Create new user
		err = h.db.QueryRowContext(ctx, `
			INSERT INTO users (email, name, avatar_url, provider, provider_id)
			VALUES ($1, $2, $3, $4, $5)
			RETURNING id, email, name, avatar_url
		`, pu.Email, pu.Name, pu.AvatarURL, provider, pu.ProviderID).Scan(
			&user.ID, &user.Email, &user.Name, &user.AvatarURL,
		)
		if err != nil {
			return nil, err
		}
	} else if err != nil {
		return nil, err
	} else {
		// Update existing user
		_, err = h.db.ExecContext(ctx, `
			UPDATE users
			SET name = $1, avatar_url = $2, updated_at = NOW()
			WHERE id = $3
		`, pu.Name, pu.AvatarURL, user.ID)
		if err != nil {
			return nil, err
		}
		user.Name = pu.Name
		user.AvatarURL = pu.AvatarURL
	}

	return &user, nil
}

func (h *AuthHandler) createSession(ctx context.Context, userID, refreshToken string) error {
	hash := sha256.Sum256([]byte(refreshToken))
	hashStr := hex.EncodeToString(hash[:])
	
	_, err := h.db.ExecContext(ctx, `
		INSERT INTO sessions (user_id, refresh_token_hash, expires_at)
		VALUES ($1, $2, $3)
	`, userID, hashStr, time.Now().Add(30*24*time.Hour))
	
	return err
}

type Session struct {
	ID string
}

func (h *AuthHandler) validateRefreshToken(ctx context.Context, refreshToken string) (*Session, *User, error) {
	hash := sha256.Sum256([]byte(refreshToken))
	hashStr := hex.EncodeToString(hash[:])
	
	var session Session
	var user User
	err := h.db.QueryRowContext(ctx, `
		SELECT s.id, u.id, u.email, u.name, u.avatar_url
		FROM sessions s
		JOIN users u ON s.user_id = u.id
		WHERE s.refresh_token_hash = $1 AND s.expires_at > NOW()
	`, hashStr).Scan(&session.ID, &user.ID, &user.Email, &user.Name, &user.AvatarURL)
	
	if err != nil {
		return nil, nil, err
	}
	
	return &session, &user, nil
}

func (h *AuthHandler) rotateRefreshToken(ctx context.Context, sessionID, newRefreshToken string) error {
	hash := sha256.Sum256([]byte(newRefreshToken))
	hashStr := hex.EncodeToString(hash[:])
	
	_, err := h.db.ExecContext(ctx, `
		UPDATE sessions
		SET refresh_token_hash = $1, last_used_at = NOW(), expires_at = $2
		WHERE id = $3
	`, hashStr, time.Now().Add(30*24*time.Hour), sessionID)
	
	return err
}

func writeError(w http.ResponseWriter, status int, code, message string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(map[string]interface{}{
		"error": map[string]string{
			"code":    code,
			"message": message,
		},
	})
}

// Auth middleware
func (h *AuthHandler) AuthMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		authHeader := r.Header.Get("Authorization")
		if authHeader == "" {
			writeError(w, http.StatusUnauthorized, "unauthorized", "Missing authorization header")
			return
		}

		parts := strings.SplitN(authHeader, " ", 2)
		if len(parts) != 2 || parts[0] != "Bearer" {
			writeError(w, http.StatusUnauthorized, "unauthorized", "Invalid authorization header")
			return
		}

		token := parts[1]
		claims, err := h.jwtManager.ValidateToken(token)
		if err != nil {
			writeError(w, http.StatusUnauthorized, "unauthorized", "Invalid or expired token")
			return
		}

		// Add user info to context
		ctx := context.WithValue(r.Context(), "userID", claims.UserID)
		ctx = context.WithValue(ctx, "userEmail", claims.Email)
		ctx = context.WithValue(ctx, "userOrgs", claims.Orgs)
		
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}
