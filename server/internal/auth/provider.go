package auth

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/frannpineroo/teamup/server/internal/domain"
)

// TokenSet is what a provider hands back from the code exchange.
type TokenSet struct {
	AccessToken  string
	RefreshToken string
	ExpiresAt    *time.Time
	Scopes       string
}

// Profile is the normalised subset of a provider profile the server persists.
type Profile struct {
	ProviderUserID string
	Email          string
	Name           string
	Login          string
	AvatarURL      string
}

// Provider is the seam that makes the broker unit-testable: tests substitute a fake that
// returns canned values instead of talking to GitHub or Google.
type Provider interface {
	Name() domain.Provider
	// AuthorizeURL is where the system browser is sent. `state` is the login session id.
	AuthorizeURL(state, redirectURI string) string
	Exchange(ctx context.Context, code, redirectURI string) (*TokenSet, error)
	FetchProfile(ctx context.Context, tok *TokenSet) (*Profile, error)
}

// httpProvider carries the plumbing shared by the two real providers.
type httpProvider struct {
	client *http.Client
}

func (p httpProvider) http() *http.Client {
	if p.client != nil {
		return p.client
	}
	return &http.Client{Timeout: 15 * time.Second}
}

// getJSON issues an authenticated GET and decodes the response into out.
func (p httpProvider) getJSON(ctx context.Context, endpoint, accessToken string, headers map[string]string, out any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return fmt.Errorf("auth: build request for %s: %w", endpoint, err)
	}
	req.Header.Set("Authorization", "Bearer "+accessToken)
	req.Header.Set("Accept", "application/json")
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	resp, err := p.http().Do(req)
	if err != nil {
		return fmt.Errorf("auth: GET %s: %w", endpoint, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return fmt.Errorf("auth: GET %s: status %d: %s", endpoint, resp.StatusCode, strings.TrimSpace(string(body)))
	}
	if err := json.NewDecoder(resp.Body).Decode(out); err != nil {
		return fmt.Errorf("auth: decode %s: %w", endpoint, err)
	}
	return nil
}

// postForm exchanges an authorization code at a token endpoint.
func (p httpProvider) postForm(ctx context.Context, endpoint string, form url.Values) (*TokenSet, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, strings.NewReader(form.Encode()))
	if err != nil {
		return nil, fmt.Errorf("auth: build token request: %w", err)
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("Accept", "application/json")

	resp, err := p.http().Do(req)
	if err != nil {
		return nil, fmt.Errorf("auth: POST %s: %w", endpoint, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return nil, fmt.Errorf("auth: POST %s: status %d: %s", endpoint, resp.StatusCode, strings.TrimSpace(string(body)))
	}

	var payload struct {
		AccessToken      string `json:"access_token"`
		RefreshToken     string `json:"refresh_token"`
		ExpiresIn        int64  `json:"expires_in"`
		Scope            string `json:"scope"`
		Error            string `json:"error"`
		ErrorDescription string `json:"error_description"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil {
		return nil, fmt.Errorf("auth: decode token response: %w", err)
	}
	if payload.Error != "" {
		return nil, fmt.Errorf("auth: provider rejected code: %s: %s", payload.Error, payload.ErrorDescription)
	}
	if payload.AccessToken == "" {
		return nil, fmt.Errorf("auth: provider returned no access token")
	}

	tok := &TokenSet{AccessToken: payload.AccessToken, RefreshToken: payload.RefreshToken, Scopes: payload.Scope}
	if payload.ExpiresIn > 0 {
		exp := time.Now().UTC().Add(time.Duration(payload.ExpiresIn) * time.Second)
		tok.ExpiresAt = &exp
	}
	return tok, nil
}

// --- GitHub -------------------------------------------------------------------------

// GitHubProvider is the confidential-client half of the GitHub OAuth app.
type GitHubProvider struct {
	httpProvider
	ClientID     string
	ClientSecret string
	RedirectURI  string // our own /v1/auth/github/callback

	// Endpoints are fields so tests can point them at an httptest server.
	AuthorizeEndpoint string
	TokenEndpoint     string
	UserEndpoint      string
	EmailsEndpoint    string
}

func NewGitHubProvider(clientID, clientSecret, callbackURL string, client *http.Client) *GitHubProvider {
	return &GitHubProvider{
		httpProvider:      httpProvider{client: client},
		ClientID:          clientID,
		ClientSecret:      clientSecret,
		RedirectURI:       callbackURL,
		AuthorizeEndpoint: "https://github.com/login/oauth/authorize",
		TokenEndpoint:     "https://github.com/login/oauth/access_token",
		UserEndpoint:      "https://api.github.com/user",
		EmailsEndpoint:    "https://api.github.com/user/emails",
	}
}

func (p *GitHubProvider) Name() domain.Provider { return domain.ProviderGitHub }

func (p *GitHubProvider) AuthorizeURL(state, _ string) string {
	q := url.Values{
		"client_id":    {p.ClientID},
		"redirect_uri": {p.RedirectURI},
		"scope":        {"read:user user:email"},
		"state":        {state},
	}
	return p.AuthorizeEndpoint + "?" + q.Encode()
}

func (p *GitHubProvider) Exchange(ctx context.Context, code, _ string) (*TokenSet, error) {
	return p.postForm(ctx, p.TokenEndpoint, url.Values{
		"client_id":     {p.ClientID},
		"client_secret": {p.ClientSecret},
		"code":          {code},
		"redirect_uri":  {p.RedirectURI},
	})
}

func (p *GitHubProvider) FetchProfile(ctx context.Context, tok *TokenSet) (*Profile, error) {
	var user struct {
		ID        int64  `json:"id"`
		Login     string `json:"login"`
		Name      string `json:"name"`
		Email     string `json:"email"`
		AvatarURL string `json:"avatar_url"`
	}
	headers := map[string]string{"X-GitHub-Api-Version": "2022-11-28"}
	if err := p.getJSON(ctx, p.UserEndpoint, tok.AccessToken, headers, &user); err != nil {
		return nil, err
	}

	email := user.Email
	if email == "" {
		// GitHub hides the email on /user unless it is public, so fall back to the
		// verified-primary from /user/emails. An unverified address is never accepted.
		var emails []struct {
			Email    string `json:"email"`
			Primary  bool   `json:"primary"`
			Verified bool   `json:"verified"`
		}
		if err := p.getJSON(ctx, p.EmailsEndpoint, tok.AccessToken, headers, &emails); err != nil {
			return nil, err
		}
		for _, e := range emails {
			if e.Primary && e.Verified {
				email = e.Email
				break
			}
		}
	}
	if email == "" {
		return nil, fmt.Errorf("auth: github account has no verified primary email")
	}

	name := user.Name
	if name == "" {
		name = user.Login
	}
	return &Profile{
		ProviderUserID: fmt.Sprintf("%d", user.ID),
		Email:          strings.ToLower(email),
		Name:           name,
		Login:          user.Login,
		AvatarURL:      user.AvatarURL,
	}, nil
}

// --- Google -------------------------------------------------------------------------

type GoogleProvider struct {
	httpProvider
	ClientID     string
	ClientSecret string
	RedirectURI  string

	AuthorizeEndpoint string
	TokenEndpoint     string
	UserInfoEndpoint  string
}

func NewGoogleProvider(clientID, clientSecret, callbackURL string, client *http.Client) *GoogleProvider {
	return &GoogleProvider{
		httpProvider:      httpProvider{client: client},
		ClientID:          clientID,
		ClientSecret:      clientSecret,
		RedirectURI:       callbackURL,
		AuthorizeEndpoint: "https://accounts.google.com/o/oauth2/v2/auth",
		TokenEndpoint:     "https://oauth2.googleapis.com/token",
		UserInfoEndpoint:  "https://openidconnect.googleapis.com/v1/userinfo",
	}
}

func (p *GoogleProvider) Name() domain.Provider { return domain.ProviderGoogle }

func (p *GoogleProvider) AuthorizeURL(state, _ string) string {
	q := url.Values{
		"client_id":     {p.ClientID},
		"redirect_uri":  {p.RedirectURI},
		"response_type": {"code"},
		"scope":         {"openid email profile"},
		"state":         {state},
		"access_type":   {"offline"},
		"prompt":        {"consent"},
	}
	return p.AuthorizeEndpoint + "?" + q.Encode()
}

func (p *GoogleProvider) Exchange(ctx context.Context, code, _ string) (*TokenSet, error) {
	return p.postForm(ctx, p.TokenEndpoint, url.Values{
		"client_id":     {p.ClientID},
		"client_secret": {p.ClientSecret},
		"code":          {code},
		"grant_type":    {"authorization_code"},
		"redirect_uri":  {p.RedirectURI},
	})
}

func (p *GoogleProvider) FetchProfile(ctx context.Context, tok *TokenSet) (*Profile, error) {
	var info struct {
		Sub           string `json:"sub"`
		Email         string `json:"email"`
		EmailVerified bool   `json:"email_verified"`
		Name          string `json:"name"`
		Picture       string `json:"picture"`
	}
	if err := p.getJSON(ctx, p.UserInfoEndpoint, tok.AccessToken, nil, &info); err != nil {
		return nil, err
	}
	if !info.EmailVerified {
		return nil, fmt.Errorf("auth: google account email is not verified")
	}
	name := info.Name
	if name == "" {
		name = info.Email
	}
	return &Profile{
		ProviderUserID: info.Sub,
		Email:          strings.ToLower(info.Email),
		Name:           name,
		AvatarURL:      info.Picture,
	}, nil
}
