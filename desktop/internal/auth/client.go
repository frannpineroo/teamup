package auth

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"sync"
	"time"
)

// accessTokenMargin is how much life an access token must have left to be handed out.
const accessTokenMargin = 30 * time.Second

// Client holds this device's session against one teamup server.
type Client struct {
	BaseURL      string
	HTTP         *http.Client
	Keychain     Keychain
	DeviceID     string
	DeviceName   string
	OpenBrowser  func(url string) error
	Now          func() time.Time
	LoginTimeout time.Duration // 0 means 5 minutes

	// mu serializes refreshes so a rotated refresh token is never presented twice.
	mu      sync.Mutex
	access  string
	expires time.Time
}

type tokenResponse struct {
	AccessToken  string `json:"accessToken"`
	ExpiresIn    int    `json:"expiresIn"`
	RefreshToken string `json:"refreshToken"`
}

func (c *Client) now() time.Time {
	if c.Now != nil {
		return c.Now()
	}
	return time.Now()
}

func (c *Client) httpClient() *http.Client {
	if c.HTTP != nil {
		return c.HTTP
	}
	return http.DefaultClient
}

// Restore refreshes from the keychain. false, nil when there is no usable token.
func (c *Client) Restore(ctx context.Context) (bool, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if err := c.refreshLocked(ctx); err != nil {
		if errors.Is(err, ErrSignedOut) {
			return false, nil
		}
		return false, err
	}
	return true, nil
}

// AccessToken returns a token valid for at least 30 s more, refreshing if needed.
func (c *Client) AccessToken(ctx context.Context) (string, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.access != "" && c.now().Add(accessTokenMargin).Before(c.expires) {
		return c.access, nil
	}
	if err := c.refreshLocked(ctx); err != nil {
		return "", err
	}
	return c.access, nil
}

// Invalidate forgets the cached access token so the next AccessToken refreshes.
func (c *Client) Invalidate() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.access = ""
}

// Do sends an authorized JSON request. On 401 it refreshes once and retries.
// Non-2xx answers return *HTTPError. out may be nil.
func (c *Client) Do(ctx context.Context, method, path string, body, out any) error {
	var payload []byte
	if body != nil {
		var err error
		if payload, err = json.Marshal(body); err != nil {
			return fmt.Errorf("auth: encode request: %w", err)
		}
	}
	for attempt := 0; ; attempt++ {
		token, err := c.AccessToken(ctx)
		if err != nil {
			return err
		}
		resp, err := c.send(ctx, method, path, payload, token)
		if err != nil {
			return err
		}
		if resp.StatusCode == http.StatusUnauthorized && attempt == 0 {
			resp.Body.Close()
			c.Invalidate()
			continue
		}
		defer resp.Body.Close()
		if resp.StatusCode < 200 || resp.StatusCode > 299 {
			return readError(resp)
		}
		if out == nil {
			return nil
		}
		if err := json.NewDecoder(resp.Body).Decode(out); err != nil && !errors.Is(err, io.EOF) {
			return fmt.Errorf("auth: decode response: %w", err)
		}
		return nil
	}
}

// Methods returns GET /v1/auth/methods: the sign-in methods the server offers.
func (c *Client) Methods(ctx context.Context) ([]string, error) {
	resp, err := c.send(ctx, http.MethodGet, "/v1/auth/methods", nil, "")
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, readError(resp)
	}
	var body struct {
		Methods []string `json:"methods"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		return nil, fmt.Errorf("auth: decode methods: %w", err)
	}
	return body.Methods, nil
}

// EmailSend asks the server to email a sign-in code to email.
func (c *Client) EmailSend(ctx context.Context, email string) error {
	resp, err := c.send(ctx, http.MethodPost, "/v1/auth/email/send", mustJSON(map[string]string{"email": email}), "")
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode > 299 {
		return readError(resp)
	}
	return nil
}

// EmailVerify redeems an emailed code (the email_code grant) for this device and stores
// the session like SignIn. name is only needed for an email that has no user yet; the
// server's error code (invalid_code, name_required, rate_limited) comes back intact.
func (c *Client) EmailVerify(ctx context.Context, email, code, name string) error {
	tok, err := c.exchange(ctx, mustJSON(map[string]string{
		"grantType": "email_code", "email": email, "code": code, "name": name,
		"deviceId": c.DeviceID, "deviceName": c.DeviceName,
	}))
	if err != nil {
		return err
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.storeLocked(tok)
}

// Me returns GET /v1/me verbatim.
func (c *Client) Me(ctx context.Context) (json.RawMessage, error) {
	var me json.RawMessage
	if err := c.Do(ctx, http.MethodGet, "/v1/me", nil, &me); err != nil {
		return nil, err
	}
	return me, nil
}

// SignOut revokes the device session on the server when it can, and always forgets the
// local tokens.
func (c *Client) SignOut(ctx context.Context) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	if refresh, err := c.Keychain.Get(); err == nil {
		// Best effort: an unreachable server must not keep the user signed in locally.
		if resp, err := c.send(ctx, http.MethodPost, "/v1/auth/logout", mustJSON(map[string]string{"refreshToken": refresh}), ""); err == nil {
			resp.Body.Close()
		}
	}
	c.access = ""
	c.expires = time.Time{}
	return c.Keychain.Delete()
}

// refreshLocked trades the stored refresh token for a new pair. The caller holds c.mu.
func (c *Client) refreshLocked(ctx context.Context) error {
	refresh, err := c.Keychain.Get()
	if errors.Is(err, ErrNoToken) {
		return ErrSignedOut
	}
	if err != nil {
		return fmt.Errorf("auth: read keychain: %w", err)
	}
	body := mustJSON(map[string]string{"grantType": "refresh_token", "refreshToken": refresh})
	tok, err := c.exchange(ctx, body)
	var he *HTTPError
	if errors.As(err, &he) && he.Status == http.StatusUnauthorized {
		c.access = ""
		if err := c.Keychain.Delete(); err != nil {
			return fmt.Errorf("auth: clear keychain: %w", err)
		}
		return ErrSignedOut
	}
	if err != nil {
		return err
	}
	return c.storeLocked(tok)
}

// exchange posts to /v1/auth/token and decodes the token pair.
func (c *Client) exchange(ctx context.Context, body []byte) (tokenResponse, error) {
	resp, err := c.send(ctx, http.MethodPost, "/v1/auth/token", body, "")
	if err != nil {
		return tokenResponse{}, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return tokenResponse{}, readError(resp)
	}
	var tok tokenResponse
	if err := json.NewDecoder(resp.Body).Decode(&tok); err != nil || tok.AccessToken == "" || tok.RefreshToken == "" {
		return tokenResponse{}, fmt.Errorf("auth: malformed token response")
	}
	return tok, nil
}

// storeLocked persists the rotated refresh token before caching the access token, so a
// crash never leaves the keychain holding a token the server already revoked.
func (c *Client) storeLocked(tok tokenResponse) error {
	if err := c.Keychain.Set(tok.RefreshToken); err != nil {
		return fmt.Errorf("auth: write keychain: %w", err)
	}
	c.access = tok.AccessToken
	c.expires = c.now().Add(time.Duration(tok.ExpiresIn) * time.Second)
	return nil
}

func (c *Client) send(ctx context.Context, method, path string, body []byte, token string) (*http.Response, error) {
	var reader io.Reader
	if body != nil {
		reader = bytes.NewReader(body)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.BaseURL+path, reader)
	if err != nil {
		return nil, err
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	return c.httpClient().Do(req)
}

func mustJSON(v any) []byte {
	out, err := json.Marshal(v)
	if err != nil {
		panic(err)
	}
	return out
}
