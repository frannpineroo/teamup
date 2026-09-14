package api

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/frannpineroo/teamup/server/internal/auth"
	"github.com/frannpineroo/teamup/server/internal/crypto"
	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/seed"
	"github.com/frannpineroo/teamup/server/internal/store"
)

const (
	loginSessionTTL = 10 * time.Minute
	authCodeTTL     = 60 * time.Second
	refreshTokenTTL = 30 * 24 * time.Hour

	maxClientStateLen = 512
	maxDeviceFieldLen = 200
	maxUserAgentLen   = 512
)

// challengePattern is the shape of base64url(sha256(verifier)) without padding.
var challengePattern = regexp.MustCompile(`^[A-Za-z0-9_-]{43}$`)

var errInvalidGrant = errors.New("invalid or expired authorization code")

// handleAuthStart is GET /v1/auth/{provider}/start. It records the desktop's PKCE
// challenge and loopback redirect in a login session and sends the browser to the
// provider with the session id as the provider-facing state.
func (s *Server) handleAuthStart(w http.ResponseWriter, r *http.Request) {
	name := domain.Provider(chi.URLParam(r, "provider"))
	if !name.Valid() {
		writeError(w, http.StatusNotFound, CodeNotFound, "unknown provider")
		return
	}
	p, ok := s.providers[name]
	if !ok {
		writeError(w, http.StatusBadRequest, CodeBadRequest, fmt.Sprintf("provider %s is not configured", name))
		return
	}

	q := r.URL.Query()
	redirectURI := q.Get("redirect_uri")
	if err := auth.ValidateRedirectURI(redirectURI); err != nil {
		writeError(w, http.StatusBadRequest, CodeBadRequest, err.Error())
		return
	}
	if err := auth.ValidateChallengeMethod(q.Get("code_challenge_method")); err != nil {
		writeError(w, http.StatusBadRequest, CodeBadRequest, err.Error())
		return
	}
	challenge := q.Get("code_challenge")
	if !challengePattern.MatchString(challenge) {
		writeError(w, http.StatusBadRequest, CodeBadRequest, "code_challenge must be an unpadded base64url SHA-256 digest")
		return
	}
	clientState := q.Get("state")
	if clientState == "" || len(clientState) > maxClientStateLen {
		writeError(w, http.StatusBadRequest, CodeBadRequest, "state is required and must be at most 512 characters")
		return
	}

	id, err := crypto.RandomToken(32)
	if err != nil {
		s.internal(w, r, err)
		return
	}
	now := s.now()
	ls := &domain.LoginSession{
		ID:            id,
		Provider:      name,
		RedirectURI:   redirectURI,
		ClientState:   clientState,
		CodeChallenge: challenge,
		ExpiresAt:     now.Add(loginSessionTTL),
		CreatedAt:     now,
	}
	if err := s.store.CreateLoginSession(r.Context(), ls); err != nil {
		s.internal(w, r, err)
		return
	}
	http.Redirect(w, r, p.AuthorizeURL(id, redirectURI), http.StatusFound)
}

// handleAuthCallback is GET /v1/auth/{provider}/callback, the provider's redirect target.
// Until the login session is found and valid there is no trusted place to redirect to, so
// those failures are plain errors; afterwards failures go back to the desktop's loopback.
func (s *Server) handleAuthCallback(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	name := domain.Provider(chi.URLParam(r, "provider"))
	q := r.URL.Query()

	state := q.Get("state")
	if state == "" {
		writeError(w, http.StatusBadRequest, CodeBadRequest, "missing state")
		return
	}
	ls, err := s.store.GetLoginSession(ctx, state)
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusBadRequest, CodeBadRequest, "unknown or expired login session")
		return
	} else if err != nil {
		s.internal(w, r, err)
		return
	}
	now := s.now()
	if ls.Provider != name || ls.ConsumedAt != nil || ls.AuthCodeHash != nil || !now.Before(ls.ExpiresAt) {
		writeError(w, http.StatusBadRequest, CodeBadRequest, "unknown or expired login session")
		return
	}

	fail := func(code, description string) {
		// Burn the session so a failed login cannot be retried with the same state.
		_ = s.store.ConsumeLoginSession(ctx, ls.ID, now)
		s.redirectToClient(w, r, ls, url.Values{"error": {code}, "error_description": {description}})
	}

	if q.Get("error") != "" {
		fail("access_denied", "the provider did not authorize the login")
		return
	}
	providerCode := q.Get("code")
	if providerCode == "" {
		fail("invalid_request", "the provider returned no code")
		return
	}
	p, ok := s.providers[name]
	if !ok {
		fail("server_error", "provider is not configured")
		return
	}
	tok, err := p.Exchange(ctx, providerCode, ls.RedirectURI)
	if err != nil {
		s.log.WarnContext(ctx, "oauth code exchange failed", "provider", name, "err", err)
		fail("access_denied", "could not exchange the provider code")
		return
	}
	profile, err := p.FetchProfile(ctx, tok)
	if err != nil {
		s.log.WarnContext(ctx, "oauth profile fetch failed", "provider", name, "err", err)
		fail("access_denied", "the provider account could not be verified")
		return
	}
	user, err := s.upsertUserFromProfile(ctx, name, profile, tok, now)
	if err != nil {
		s.log.ErrorContext(ctx, "oauth user upsert failed", "provider", name, "err", err)
		fail("server_error", "could not create the account")
		return
	}

	// The auth code embeds the login session id so /token can find the session, and a
	// random secret whose hash is stored. It is valid for 60 seconds and used once.
	secret, err := crypto.RandomToken(32)
	if err != nil {
		fail("server_error", "could not issue an authorization code")
		return
	}
	authCode := ls.ID + "." + secret
	hash := crypto.HashToken(authCode)
	ls.AuthCodeHash = &hash
	ls.UserID = &user.ID
	ls.ExpiresAt = now.Add(authCodeTTL)
	if err := s.store.UpdateLoginSession(ctx, ls); err != nil {
		s.log.ErrorContext(ctx, "login session update failed", "err", err)
		fail("server_error", "could not issue an authorization code")
		return
	}
	s.redirectToClient(w, r, ls, url.Values{"code": {authCode}})
}

// redirectToClient sends the browser to the loopback redirect validated at start, always
// echoing the desktop's own state.
func (s *Server) redirectToClient(w http.ResponseWriter, r *http.Request, ls *domain.LoginSession, params url.Values) {
	params.Set("state", ls.ClientState)
	http.Redirect(w, r, ls.RedirectURI+"?"+params.Encode(), http.StatusFound)
}

// upsertUserFromProfile finds or creates the user for a provider profile and stores the
// provider tokens encrypted. Both providers only hand back verified email addresses, so a
// new identity whose email matches an existing user is linked to that user.
func (s *Server) upsertUserFromProfile(ctx context.Context, provider domain.Provider, profile *auth.Profile,
	tok *auth.TokenSet, now time.Time) (*domain.User, error) {
	email := strings.ToLower(strings.TrimSpace(profile.Email))
	if email == "" {
		return nil, errors.New("provider profile has no email")
	}

	var user *domain.User
	existing, err := s.store.GetIdentity(ctx, provider, profile.ProviderUserID)
	switch {
	case err == nil:
		if user, err = s.store.GetUser(ctx, existing.UserID); err != nil {
			return nil, err
		}
	case errors.Is(err, store.ErrNotFound):
		user, err = s.store.GetUserByEmail(ctx, email)
		if errors.Is(err, store.ErrNotFound) {
			user, err = s.createUser(ctx, email, profile, now)
		}
		if err != nil {
			return nil, err
		}
	default:
		return nil, err
	}

	if user.AvatarURL == nil && profile.AvatarURL != "" {
		user.AvatarURL = domain.Ptr(profile.AvatarURL)
		user.UpdatedAt = now
		if err := s.store.UpdateUser(ctx, user); err != nil {
			return nil, err
		}
	}

	accessEnc, err := s.cipher.EncryptString(tok.AccessToken)
	if err != nil {
		return nil, err
	}
	refreshEnc, err := s.cipher.EncryptString(tok.RefreshToken)
	if err != nil {
		return nil, err
	}
	identity := &domain.Identity{
		UserID:          user.ID,
		Provider:        provider,
		ProviderUserID:  profile.ProviderUserID,
		ProviderLogin:   ptrIfNonEmpty(profile.Login),
		AccessTokenEnc:  accessEnc,
		RefreshTokenEnc: refreshEnc,
		TokenExpiresAt:  tok.ExpiresAt,
		Scopes:          ptrIfNonEmpty(tok.Scopes),
		CreatedAt:       now,
		UpdatedAt:       now,
	}
	if existing != nil {
		identity.ID = existing.ID
	} else if identity.ID, err = crypto.RandomID("idn"); err != nil {
		return nil, err
	}
	if err := s.store.UpsertIdentity(ctx, identity); err != nil {
		return nil, err
	}
	return user, nil
}

func (s *Server) createUser(ctx context.Context, email string, profile *auth.Profile, now time.Time) (*domain.User, error) {
	id, err := crypto.RandomID("usr")
	if err != nil {
		return nil, err
	}
	name := strings.TrimSpace(profile.Name)
	if name == "" {
		name, _, _ = strings.Cut(email, "@")
	}
	u := &domain.User{
		ID:        id,
		Email:     email,
		Name:      name,
		Initials:  initialsOf(name),
		AvatarURL: ptrIfNonEmpty(profile.AvatarURL),
		CreatedAt: now,
		UpdatedAt: now,
	}
	if err := s.store.CreateUser(ctx, u); err != nil {
		return nil, err
	}
	return u, nil
}

type tokenRequest struct {
	GrantType    string `json:"grantType"`
	Code         string `json:"code"`
	CodeVerifier string `json:"codeVerifier"`
	DeviceID     string `json:"deviceId"`
	DeviceName   string `json:"deviceName"`
	RefreshToken string `json:"refreshToken"`
}

type tokenResponse struct {
	AccessToken  string  `json:"accessToken"`
	TokenType    string  `json:"tokenType"`
	ExpiresIn    int     `json:"expiresIn"`
	RefreshToken string  `json:"refreshToken"`
	User         userDTO `json:"user"`
}

// handleAuthToken is POST /v1/auth/token for both grants.
func (s *Server) handleAuthToken(w http.ResponseWriter, r *http.Request) {
	var req tokenRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	switch req.GrantType {
	case "authorization_code":
		s.grantAuthorizationCode(w, r, req)
	case "refresh_token":
		s.grantRefreshToken(w, r, req)
	default:
		writeError(w, http.StatusBadRequest, CodeBadRequest, "grantType must be authorization_code or refresh_token")
	}
}

func (s *Server) grantAuthorizationCode(w http.ResponseWriter, r *http.Request, req tokenRequest) {
	ctx := r.Context()
	if req.DeviceID == "" || len(req.DeviceID) > maxDeviceFieldLen || len(req.DeviceName) > maxDeviceFieldLen {
		writeError(w, http.StatusBadRequest, CodeBadRequest, "deviceId is required; deviceId and deviceName are at most 200 characters")
		return
	}
	if req.Code == "" || req.CodeVerifier == "" {
		writeError(w, http.StatusBadRequest, CodeBadRequest, "code and codeVerifier are required")
		return
	}
	sessionID, _, ok := strings.Cut(req.Code, ".")
	if !ok {
		writeError(w, http.StatusUnauthorized, CodeUnauthorized, errInvalidGrant.Error())
		return
	}
	ls, err := s.store.GetLoginSession(ctx, sessionID)
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusUnauthorized, CodeUnauthorized, errInvalidGrant.Error())
		return
	} else if err != nil {
		s.internal(w, r, err)
		return
	}
	now := s.now()
	if ls.AuthCodeHash == nil || ls.UserID == nil || ls.ConsumedAt != nil || !now.Before(ls.ExpiresAt) ||
		!crypto.ConstantTimeEqual(*ls.AuthCodeHash, crypto.HashToken(req.Code)) {
		writeError(w, http.StatusUnauthorized, CodeUnauthorized, errInvalidGrant.Error())
		return
	}
	// Consume before checking the verifier: a wrong verifier burns the code, so it cannot
	// be brute forced.
	if err := s.store.ConsumeLoginSession(ctx, ls.ID, now); errors.Is(err, store.ErrConflict) || errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusUnauthorized, CodeUnauthorized, errInvalidGrant.Error())
		return
	} else if err != nil {
		s.internal(w, r, err)
		return
	}
	if err := auth.VerifyPKCE(ls.CodeChallenge, req.CodeVerifier); err != nil {
		writeError(w, http.StatusUnauthorized, CodeUnauthorized, "code_verifier does not match the code_challenge")
		return
	}
	user, err := s.store.GetUser(ctx, *ls.UserID)
	if err != nil {
		s.storeError(w, r, err, "user not found", "conflict")
		return
	}
	s.issueSession(w, r, user, req.DeviceID, ptrIfNonEmpty(req.DeviceName), nil)
}

func (s *Server) grantRefreshToken(w http.ResponseWriter, r *http.Request, req tokenRequest) {
	ctx := r.Context()
	if req.RefreshToken == "" {
		writeError(w, http.StatusBadRequest, CodeBadRequest, "refreshToken is required")
		return
	}
	ds, err := s.store.GetDeviceSessionByRefreshHash(ctx, crypto.HashToken(req.RefreshToken))
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusUnauthorized, CodeUnauthorized, "invalid refresh token")
		return
	} else if err != nil {
		s.internal(w, r, err)
		return
	}
	if ds.RevokedAt != nil {
		s.revokeChain(ctx, ds, "revoked refresh token presented")
		writeError(w, http.StatusUnauthorized, CodeUnauthorized, "invalid refresh token")
		return
	}
	if !s.now().Before(ds.ExpiresAt) {
		writeError(w, http.StatusUnauthorized, CodeUnauthorized, "refresh token expired")
		return
	}
	user, err := s.store.GetUser(ctx, ds.UserID)
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusUnauthorized, CodeUnauthorized, "invalid refresh token")
		return
	} else if err != nil {
		s.internal(w, r, err)
		return
	}
	s.issueSession(w, r, user, ds.DeviceID, ds.DeviceName, ds)
}

// revokeChain handles refresh-token reuse: whoever presents an already-rotated token is
// either the legitimate client racing itself or someone who stole it, so every session
// for that device is revoked.
func (s *Server) revokeChain(ctx context.Context, ds *domain.DeviceSession, reason string) {
	s.log.WarnContext(ctx, "revoking device session chain", "reason", reason, "userId", ds.UserID, "deviceId", ds.DeviceID)
	if err := s.store.RevokeDeviceChain(ctx, ds.UserID, ds.DeviceID); err != nil {
		s.log.ErrorContext(ctx, "revoke device chain failed", "err", err)
	}
}

// issueSession mints an access token and a new refresh token. With rotateFrom set, the old
// session is revoked in the same store operation that creates the new one.
func (s *Server) issueSession(w http.ResponseWriter, r *http.Request, user *domain.User, deviceID string,
	deviceName *string, rotateFrom *domain.DeviceSession) {
	ctx := r.Context()
	now := s.now()

	refresh, err := crypto.RandomToken(32)
	if err != nil {
		s.internal(w, r, err)
		return
	}
	sid, err := crypto.RandomID("ses")
	if err != nil {
		s.internal(w, r, err)
		return
	}
	orgs, err := s.store.ListOrgsForUser(ctx, user.ID)
	if err != nil {
		s.internal(w, r, err)
		return
	}
	orgIDs := make([]string, 0, len(orgs))
	for _, o := range orgs {
		orgIDs = append(orgIDs, o.ID)
	}
	access, _, err := s.tokens.Issue(user.ID, sid, orgIDs)
	if err != nil {
		s.internal(w, r, err)
		return
	}

	ua := r.UserAgent()
	if len(ua) > maxUserAgentLen {
		ua = ua[:maxUserAgentLen]
	}
	next := &domain.DeviceSession{
		ID:               sid,
		UserID:           user.ID,
		DeviceID:         deviceID,
		DeviceName:       deviceName,
		RefreshTokenHash: crypto.HashToken(refresh),
		UserAgent:        ptrIfNonEmpty(ua),
		LastSeenAt:       now,
		ExpiresAt:        now.Add(refreshTokenTTL),
		CreatedAt:        now,
	}
	if rotateFrom == nil {
		err = s.store.CreateDeviceSession(ctx, next)
	} else {
		err = s.store.RotateDeviceSession(ctx, rotateFrom.ID, now, next)
		if errors.Is(err, store.ErrConflict) {
			s.revokeChain(ctx, rotateFrom, "concurrent refresh token reuse")
			writeError(w, http.StatusUnauthorized, CodeUnauthorized, "invalid refresh token")
			return
		}
	}
	if err != nil {
		s.internal(w, r, err)
		return
	}

	writeJSON(w, http.StatusOK, tokenResponse{
		AccessToken:  access,
		TokenType:    "Bearer",
		ExpiresIn:    int(auth.AccessTokenTTL / time.Second),
		RefreshToken: refresh,
		User:         toUserDTO(*user),
	})
}

// handleAuthLogout is POST /v1/auth/logout. It always answers 204 so it reveals nothing
// about whether a token was valid.
func (s *Server) handleAuthLogout(w http.ResponseWriter, r *http.Request) {
	var req struct {
		RefreshToken string `json:"refreshToken"`
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxBodyBytes)
	if err := jsonDecode(r, &req); err == nil && req.RefreshToken != "" {
		ctx := r.Context()
		ds, err := s.store.GetDeviceSessionByRefreshHash(ctx, crypto.HashToken(req.RefreshToken))
		if err == nil && ds.RevokedAt == nil {
			now := s.now()
			ds.RevokedAt = &now
			if err := s.store.UpdateDeviceSession(ctx, ds); err != nil {
				s.log.ErrorContext(ctx, "logout revoke failed", "err", err)
			}
		}
	}
	w.WriteHeader(http.StatusNoContent)
}

// handleDevLogin is POST /v1/auth/dev-login. It is only routed when config.DevLoginEnabled
// holds (in-memory store and no OAuth credentials), which no real deployment satisfies.
func (s *Server) handleDevLogin(w http.ResponseWriter, r *http.Request) {
	var req struct {
		UserID   string `json:"userId"`
		DeviceID string `json:"deviceId"`
	}
	if !decodeJSON(w, r, &req) {
		return
	}
	if req.UserID == "" {
		req.UserID = seed.DefaultUserID
	}
	if req.DeviceID == "" {
		req.DeviceID = "dev-browser"
	}
	user, err := s.store.GetUser(r.Context(), req.UserID)
	if err != nil {
		s.storeError(w, r, err, "user not found", "conflict")
		return
	}
	s.issueSession(w, r, user, req.DeviceID, domain.Ptr("Development login"), nil)
}
