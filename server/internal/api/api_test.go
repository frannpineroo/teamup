package api_test

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/frannpineroo/teamup/server/internal/api"
	"github.com/frannpineroo/teamup/server/internal/auth"
	"github.com/frannpineroo/teamup/server/internal/config"
	"github.com/frannpineroo/teamup/server/internal/crypto"
	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/seed"
	"github.com/frannpineroo/teamup/server/internal/store/memstore"
	"github.com/frannpineroo/teamup/server/internal/ws"
)

const (
	loopback    = "http://127.0.0.1:5555/callback"
	goodCode    = "provider-good-code"
	verifier    = "verifier-0123456789abcdefghijklmnopqrstuvwxyz"
	otherSecret = "another-secret-that-is-at-least-32-bytes"
)

var ctx = context.Background()

type fakeProvider struct {
	profile auth.Profile
}

func (p *fakeProvider) Name() domain.Provider { return domain.ProviderGitHub }

func (p *fakeProvider) AuthorizeURL(state, _ string) string {
	return "https://provider.test/authorize?state=" + url.QueryEscape(state)
}

func (p *fakeProvider) Exchange(_ context.Context, code, _ string) (*auth.TokenSet, error) {
	if code != goodCode {
		return nil, errors.New("bad code")
	}
	return &auth.TokenSet{AccessToken: "provider-access", RefreshToken: "provider-refresh", Scopes: "read:user"}, nil
}

func (p *fakeProvider) FetchProfile(context.Context, *auth.TokenSet) (*auth.Profile, error) {
	prof := p.profile
	return &prof, nil
}

type harness struct {
	t        *testing.T
	store    *memstore.Store
	tokens   *auth.TokenIssuer
	cipher   *crypto.Cipher
	provider *fakeProvider
	now      time.Time
	server   *httptest.Server
	client   *http.Client
	hub      *ws.Hub
}

func newHarness(t *testing.T, oauth bool) *harness {
	t.Helper()
	cfg := &config.Config{
		JWTSecret:     []byte("test-secret-that-is-at-least-32-bytes!"),
		EncryptionKey: bytes.Repeat([]byte{7}, 32),
		PublicURL:     "http://server.test",
		CORSOrigins:   []string{"http://localhost:3000"},
	}
	if oauth {
		cfg.GitHub = config.OAuthClient{ClientID: "id", ClientSecret: "secret"}
	}
	st := memstore.New()
	if err := seed.Run(ctx, st, time.Now()); err != nil {
		t.Fatal(err)
	}
	cipher, err := crypto.NewCipher(cfg.EncryptionKey)
	if err != nil {
		t.Fatal(err)
	}
	h := &harness{t: t, store: st, tokens: auth.NewTokenIssuer(cfg.JWTSecret), cipher: cipher,
		provider: &fakeProvider{profile: auth.Profile{ProviderUserID: "gh-1", Email: "new@example.com", Name: "New Person", Login: "newp"}},
		now:      time.Now().UTC(), hub: ws.New(st)}
	providers := map[domain.Provider]auth.Provider{}
	if oauth {
		providers[domain.ProviderGitHub] = h.provider
	}
	srv, err := api.New(api.Deps{Config: cfg, Store: st, Tokens: h.tokens, Cipher: cipher, Providers: providers,
		Logger: slog.New(slog.NewTextHandler(io.Discard, nil)), Now: func() time.Time { return h.now }, Hub: h.hub})
	if err != nil {
		t.Fatal(err)
	}
	h.server = httptest.NewServer(srv.Handler())
	t.Cleanup(h.server.Close)
	h.client = &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	return h
}

type result struct {
	status int
	header http.Header
	body   map[string]any
}

func (h *harness) do(method, path, token string, body any) result {
	h.t.Helper()
	var reader io.Reader
	if body != nil {
		if raw, ok := body.(string); ok {
			reader = strings.NewReader(raw)
		} else {
			b, _ := json.Marshal(body)
			reader = bytes.NewReader(b)
		}
	}
	req, _ := http.NewRequest(method, h.server.URL+path, reader)
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	resp, err := h.client.Do(req)
	if err != nil {
		h.t.Fatal(err)
	}
	defer resp.Body.Close()
	res := result{status: resp.StatusCode, header: resp.Header}
	raw, _ := io.ReadAll(resp.Body)
	if len(raw) > 0 {
		_ = json.Unmarshal(raw, &res.body)
	}
	return res
}

func (h *harness) expect(res result, status int) result {
	h.t.Helper()
	if res.status != status {
		h.t.Fatalf("status %d, want %d; body %v", res.status, status, res.body)
	}
	return res
}

func errorCode(res result) string {
	e, _ := res.body["error"].(map[string]any)
	code, _ := e["code"].(string)
	return code
}

func (h *harness) tokenFor(userID string) string {
	h.t.Helper()
	tok, _, err := h.tokens.Issue(userID, "test-session", nil)
	if err != nil {
		h.t.Fatal(err)
	}
	return tok
}

func startQuery(challenge, method string) string {
	return url.Values{"redirect_uri": {loopback}, "code_challenge": {challenge},
		"code_challenge_method": {method}, "state": {"client-state"}}.Encode()
}

// authorize runs start and callback and returns the auth code sent to the loopback.
func (h *harness) authorize() string {
	h.t.Helper()
	res := h.expect(h.do("GET", "/v1/auth/github/start?"+startQuery(auth.S256Challenge(verifier), "S256"), "", nil), http.StatusFound)
	providerURL, _ := url.Parse(res.header.Get("Location"))
	state := providerURL.Query().Get("state")

	res = h.expect(h.do("GET", "/v1/auth/github/callback?"+url.Values{"code": {goodCode}, "state": {state}}.Encode(), "", nil), http.StatusFound)
	back, _ := url.Parse(res.header.Get("Location"))
	if !strings.HasPrefix(back.String(), loopback+"?") || back.Query().Get("state") != "client-state" || back.Query().Get("code") == "" {
		h.t.Fatalf("callback redirect = %s", back)
	}
	return back.Query().Get("code")
}

func (h *harness) redeem(code, codeVerifier string) result {
	return h.do("POST", "/v1/auth/token", "", map[string]string{"grantType": "authorization_code", "code": code,
		"codeVerifier": codeVerifier, "deviceId": "device-1", "deviceName": "Laptop"})
}

func (h *harness) refresh(token string) result {
	return h.do("POST", "/v1/auth/token", "", map[string]string{"grantType": "refresh_token", "refreshToken": token})
}

func str(m map[string]any, keys ...string) string {
	var cur any = m
	for _, k := range keys {
		mm, _ := cur.(map[string]any)
		cur = mm[k]
	}
	s, _ := cur.(string)
	return s
}

func TestBrokerFlowCreatesUserAndEncryptsProviderTokens(t *testing.T) {
	h := newHarness(t, true)
	code := h.authorize()
	res := h.expect(h.redeem(code, verifier), http.StatusOK)
	if res.body["tokenType"] != "Bearer" || res.body["expiresIn"] != float64(900) || str(res.body, "user", "email") != "new@example.com" {
		t.Fatalf("token response = %v", res.body)
	}
	access := str(res.body, "accessToken")

	claims, err := h.tokens.Verify(access)
	if err != nil || claims.SessionID() == "" {
		t.Fatalf("access token claims: %+v, %v", claims, err)
	}

	me := h.expect(h.do("GET", "/v1/me", access, nil), http.StatusOK)
	if str(me.body, "user", "initials") != "NP" {
		t.Fatalf("/v1/me = %v", me.body)
	}

	identity, err := h.store.GetIdentity(ctx, domain.ProviderGitHub, "gh-1")
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(identity.AccessTokenEnc, []byte("provider-access")) {
		t.Fatal("provider access token stored in plaintext")
	}
	if plain, err := h.cipher.DecryptString(identity.AccessTokenEnc); err != nil || plain != "provider-access" {
		t.Fatalf("decrypt provider token = %q, %v", plain, err)
	}

	// The auth code is single use.
	if res := h.redeem(code, verifier); res.status != http.StatusUnauthorized || errorCode(res) != "unauthorized" {
		t.Fatalf("second redemption = %d %v", res.status, res.body)
	}
}

func TestBrokerLinksExistingUserByVerifiedEmail(t *testing.T) {
	h := newHarness(t, true)
	h.provider.profile.Email = "Francisco@teamup.dev"
	res := h.expect(h.redeem(h.authorize(), verifier), http.StatusOK)
	if str(res.body, "user", "id") != "francisco" {
		t.Fatalf("linked user = %v", res.body["user"])
	}
	claims, _ := h.tokens.Verify(str(res.body, "accessToken"))
	if len(claims.Orgs) != 1 || claims.Orgs[0] != seed.OrgID {
		t.Fatalf("orgs claim = %v", claims.Orgs)
	}
	me := h.expect(h.do("GET", "/v1/me", str(res.body, "accessToken"), nil), http.StatusOK)
	orgs, _ := me.body["orgs"].([]any)
	workspaces, _ := me.body["workspaces"].([]any)
	if len(orgs) != 1 || orgs[0].(map[string]any)["role"] != "owner" || len(workspaces) != 1 {
		t.Fatalf("/v1/me orgs %v workspaces %v", orgs, workspaces)
	}
}

func TestBrokerRejections(t *testing.T) {
	h := newHarness(t, true)
	challenge := auth.S256Challenge(verifier)

	cases := []struct {
		name, path string
		status     int
	}{
		{"non-loopback redirect", "/v1/auth/github/start?" + strings.Replace(startQuery(challenge, "S256"), url.QueryEscape(loopback), url.QueryEscape("http://evil.test/callback"), 1), 400},
		{"localhost redirect", "/v1/auth/github/start?" + strings.Replace(startQuery(challenge, "S256"), "127.0.0.1", "localhost", 1), 400},
		{"plain method", "/v1/auth/github/start?" + startQuery(challenge, "plain"), 400},
		{"malformed challenge", "/v1/auth/github/start?" + startQuery("short", "S256"), 400},
		{"unknown provider", "/v1/auth/gitlab/start?" + startQuery(challenge, "S256"), 404},
		{"unconfigured provider", "/v1/auth/google/start?" + startQuery(challenge, "S256"), 400},
		{"callback unknown state", "/v1/auth/github/callback?code=x&state=nope", 400},
		{"callback missing state", "/v1/auth/github/callback?code=x", 400},
	}
	for _, c := range cases {
		if res := h.do("GET", c.path, "", nil); res.status != c.status {
			t.Errorf("%s: status %d, want %d (%v)", c.name, res.status, c.status, res.body)
		}
	}

	t.Run("wrong verifier burns the code", func(t *testing.T) {
		code := h.authorize()
		if res := h.redeem(code, strings.Repeat("x", 43)); res.status != http.StatusUnauthorized {
			t.Fatalf("wrong verifier = %d", res.status)
		}
		if res := h.redeem(code, verifier); res.status != http.StatusUnauthorized {
			t.Fatalf("code must be burned after a wrong verifier, got %d", res.status)
		}
	})

	t.Run("code expires after 60 seconds", func(t *testing.T) {
		code := h.authorize()
		h.now = h.now.Add(61 * time.Second)
		if res := h.redeem(code, verifier); res.status != http.StatusUnauthorized {
			t.Fatalf("expired code = %d", res.status)
		}
	})

	t.Run("tampered code", func(t *testing.T) {
		code := h.authorize()
		if res := h.redeem(code+"x", verifier); res.status != http.StatusUnauthorized {
			t.Fatalf("tampered code = %d", res.status)
		}
	})

	t.Run("provider error returns to the loopback and burns the session", func(t *testing.T) {
		res := h.expect(h.do("GET", "/v1/auth/github/start?"+startQuery(challenge, "S256"), "", nil), http.StatusFound)
		u, _ := url.Parse(res.header.Get("Location"))
		state := u.Query().Get("state")
		res = h.expect(h.do("GET", "/v1/auth/github/callback?error=access_denied&state="+url.QueryEscape(state), "", nil), http.StatusFound)
		back, _ := url.Parse(res.header.Get("Location"))
		if back.Query().Get("error") != "access_denied" || back.Query().Get("state") != "client-state" {
			t.Fatalf("error redirect = %s", back)
		}
		if res := h.do("GET", "/v1/auth/github/callback?code="+goodCode+"&state="+url.QueryEscape(state), "", nil); res.status != 400 {
			t.Fatalf("burned session accepted a callback: %d", res.status)
		}
	})

	t.Run("missing device id", func(t *testing.T) {
		res := h.do("POST", "/v1/auth/token", "", map[string]string{"grantType": "authorization_code", "code": h.authorize(), "codeVerifier": verifier})
		if res.status != http.StatusBadRequest || errorCode(res) != "bad_request" {
			t.Fatalf("missing deviceId = %d %v", res.status, res.body)
		}
	})
}

func TestRefreshRotationAndReuseRevokesChain(t *testing.T) {
	h := newHarness(t, true)
	first := h.expect(h.redeem(h.authorize(), verifier), http.StatusOK)
	r1 := str(first.body, "refreshToken")

	second := h.expect(h.refresh(r1), http.StatusOK)
	r2 := str(second.body, "refreshToken")
	if r2 == r1 || str(second.body, "accessToken") == "" {
		t.Fatal("refresh must rotate the refresh token")
	}

	if res := h.refresh(r1); res.status != http.StatusUnauthorized {
		t.Fatalf("reused refresh token = %d, want 401", res.status)
	}
	if res := h.refresh(r2); res.status != http.StatusUnauthorized {
		t.Fatalf("reuse must revoke the whole chain; newest token still works (%d)", res.status)
	}
}

func TestRefreshExpiry(t *testing.T) {
	h := newHarness(t, true)
	res := h.expect(h.redeem(h.authorize(), verifier), http.StatusOK)
	h.now = h.now.Add(31 * 24 * time.Hour)
	if res := h.refresh(str(res.body, "refreshToken")); res.status != http.StatusUnauthorized {
		t.Fatalf("expired refresh token = %d", res.status)
	}
}

func TestLogoutAlways204AndRevokes(t *testing.T) {
	h := newHarness(t, true)
	res := h.expect(h.redeem(h.authorize(), verifier), http.StatusOK)
	r := str(res.body, "refreshToken")

	h.expect(h.do("POST", "/v1/auth/logout", "", map[string]string{"refreshToken": r}), http.StatusNoContent)
	if res := h.refresh(r); res.status != http.StatusUnauthorized {
		t.Fatalf("refresh after logout = %d", res.status)
	}
	h.expect(h.do("POST", "/v1/auth/logout", "", map[string]string{"refreshToken": "garbage"}), http.StatusNoContent)
	h.expect(h.do("POST", "/v1/auth/logout", "", "not json"), http.StatusNoContent)
}

func TestAccessTokenValidation(t *testing.T) {
	h := newHarness(t, true)
	if res := h.do("GET", "/v1/me", "", nil); res.status != 401 || errorCode(res) != "unauthorized" {
		t.Fatalf("no token = %d %v", res.status, res.body)
	}

	forged, _, _ := auth.NewTokenIssuer([]byte(otherSecret)).Issue("francisco", "s", nil)
	if res := h.do("GET", "/v1/me", forged, nil); res.status != 401 {
		t.Fatalf("token signed with another secret = %d", res.status)
	}

	header := base64.RawURLEncoding.EncodeToString([]byte(`{"alg":"none","typ":"JWT"}`))
	payload := base64.RawURLEncoding.EncodeToString([]byte(`{"sub":"francisco","exp":4102444800}`))
	if res := h.do("GET", "/v1/me", header+"."+payload+".", nil); res.status != 401 {
		t.Fatalf("alg=none token = %d", res.status)
	}

	past := h.tokens.WithClock(func() time.Time { return time.Now().Add(-time.Hour) })
	expired, _, _ := past.Issue("francisco", "s", nil)
	if res := h.do("GET", "/v1/me", expired, nil); res.status != 401 {
		t.Fatalf("expired token = %d", res.status)
	}
}

func TestOrgsInvitationsAndMembers(t *testing.T) {
	h := newHarness(t, true)
	francisco, sofia, martin := h.tokenFor("francisco"), h.tokenFor("sofia"), h.tokenFor("martin")
	now := h.now
	for _, u := range []string{"eve", "zed"} {
		if err := h.store.CreateUser(ctx, &domain.User{ID: u, Email: u + "@example.com", Name: u, Initials: "X", CreatedAt: now, UpdatedAt: now}); err != nil {
			t.Fatal(err)
		}
	}
	eve := h.tokenFor("eve")

	org := h.expect(h.do("POST", "/v1/orgs", francisco, map[string]string{"name": "Acme Pagós"}), http.StatusCreated)
	if org.body["slug"] != "acme-pagos" || org.body["role"] != "owner" {
		t.Fatalf("create org = %v", org.body)
	}
	again := h.expect(h.do("POST", "/v1/orgs", francisco, map[string]string{"name": "Acme Pagós"}), http.StatusCreated)
	if again.body["slug"] != "acme-pagos-2" {
		t.Fatalf("slug collision = %v", again.body["slug"])
	}
	h.expect(h.do("POST", "/v1/orgs", francisco, map[string]string{"name": "  "}), http.StatusBadRequest)

	members := "/v1/orgs/" + seed.OrgID + "/members"
	res := h.expect(h.do("GET", members, martin, nil), http.StatusOK)
	if list, _ := res.body["members"].([]any); len(list) != 3 {
		t.Fatalf("members = %v", res.body)
	}
	if res := h.do("GET", members, eve, nil); res.status != 403 || errorCode(res) != "forbidden" {
		t.Fatalf("non-member listing members = %d", res.status)
	}

	invite := "/v1/orgs/" + seed.OrgID + "/invitations"
	checks := []struct {
		name, token string
		body        map[string]string
		status      int
	}{
		{"member cannot invite", martin, map[string]string{"email": "eve@example.com"}, 403},
		{"admin cannot invite owner", sofia, map[string]string{"email": "eve@example.com", "role": "owner"}, 403},
		{"unknown role", sofia, map[string]string{"email": "eve@example.com", "role": "superuser"}, 400},
		{"invalid email", sofia, map[string]string{"email": "not-an-email"}, 400},
		{"already a member", sofia, map[string]string{"email": "francisco@teamup.dev"}, 409},
	}
	for _, c := range checks {
		if res := h.do("POST", invite, c.token, c.body); res.status != c.status {
			t.Errorf("%s: status %d, want %d (%v)", c.name, res.status, c.status, res.body)
		}
	}

	created := h.expect(h.do("POST", invite, sofia, map[string]string{"email": "Eve@Example.com", "role": "admin"}), http.StatusCreated)
	token := str(created.body, "token")
	if token == "" || str(created.body, "invitation", "email") != "eve@example.com" {
		t.Fatalf("invitation = %v", created.body)
	}
	if _, leaked := created.body["invitation"].(map[string]any)["tokenHash"]; leaked {
		t.Fatal("invitation response leaks the token hash")
	}
	h.expect(h.do("POST", invite, sofia, map[string]string{"email": "eve@example.com"}), http.StatusConflict)

	if res := h.do("POST", "/v1/invitations/accept", martin, map[string]string{"token": token}); res.status != 403 {
		t.Fatalf("accept by another email = %d", res.status)
	}
	accepted := h.expect(h.do("POST", "/v1/invitations/accept", eve, map[string]string{"token": token}), http.StatusOK)
	if str(accepted.body, "org", "id") != seed.OrgID || accepted.body["role"] != "admin" {
		t.Fatalf("accept = %v", accepted.body)
	}
	h.expect(h.do("POST", "/v1/invitations/accept", eve, map[string]string{"token": token}), http.StatusConflict)
	h.expect(h.do("GET", members, eve, nil), http.StatusOK)
	h.expect(h.do("POST", "/v1/invitations/accept", eve, map[string]string{"token": "unknown"}), http.StatusNotFound)

	// Expired invitations cannot be accepted and are reissued instead of blocking.
	zedInvite := h.expect(h.do("POST", invite, francisco, map[string]string{"email": "zed@example.com"}), http.StatusCreated)
	h.now = h.now.Add(8 * 24 * time.Hour)
	zed := h.tokenFor("zed")
	h.expect(h.do("POST", "/v1/invitations/accept", zed, map[string]string{"token": str(zedInvite.body, "token")}), http.StatusNotFound)
	reissued := h.expect(h.do("POST", invite, francisco, map[string]string{"email": "zed@example.com"}), http.StatusCreated)
	h.expect(h.do("POST", "/v1/invitations/accept", zed, map[string]string{"token": str(reissued.body, "token")}), http.StatusOK)
}

func TestAgents(t *testing.T) {
	h := newHarness(t, true)
	path := "/v1/orgs/" + seed.OrgID + "/agents"
	res := h.expect(h.do("GET", path, h.tokenFor("martin"), nil), http.StatusOK)
	if list, _ := res.body["agents"].([]any); len(list) != 4 {
		t.Fatalf("agents = %v", res.body)
	}
	body := map[string]string{"name": "Release Bot", "provider": "Claude", "model": "Opus"}
	h.expect(h.do("POST", path, h.tokenFor("martin"), body), http.StatusForbidden)
	created := h.expect(h.do("POST", path, h.tokenFor("sofia"), body), http.StatusCreated)
	if str(created.body, "agent", "initials") != "RB" || str(created.body, "agent", "orgId") != seed.OrgID {
		t.Fatalf("created agent = %v", created.body)
	}
	h.expect(h.do("POST", path, h.tokenFor("sofia"), map[string]string{"name": "No model", "provider": "x"}), http.StatusBadRequest)
}

func TestDevLoginOnlyWithoutOAuth(t *testing.T) {
	withOAuth := newHarness(t, true)
	withOAuth.expect(withOAuth.do("POST", "/v1/auth/dev-login", "", map[string]string{}), http.StatusNotFound)

	dev := newHarness(t, false)
	res := dev.expect(dev.do("POST", "/v1/auth/dev-login", "", map[string]any{"provider": "github"}), http.StatusOK)
	if str(res.body, "user", "id") != seed.DefaultUserID || str(res.body, "refreshToken") == "" {
		t.Fatalf("dev login = %v", res.body)
	}
	dev.expect(dev.refresh(str(res.body, "refreshToken")), http.StatusOK)
}

func TestCORSAndErrorShape(t *testing.T) {
	h := newHarness(t, true)
	preflight := func(origin string) *http.Response {
		req, _ := http.NewRequest(http.MethodOptions, h.server.URL+"/v1/me", nil)
		req.Header.Set("Origin", origin)
		req.Header.Set("Access-Control-Request-Method", "GET")
		resp, err := h.client.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		return resp
	}
	if resp := preflight("http://localhost:3000"); resp.StatusCode != 204 || resp.Header.Get("Access-Control-Allow-Origin") != "http://localhost:3000" {
		t.Fatalf("allowed preflight = %d %v", resp.StatusCode, resp.Header)
	}
	if resp := preflight("http://evil.test"); resp.Header.Get("Access-Control-Allow-Origin") != "" {
		t.Fatal("disallowed origin got CORS headers")
	}

	res := h.do("GET", "/v1/nope", "", nil)
	if res.status != 404 || errorCode(res) != "not_found" || res.header.Get("Cache-Control") != "no-store" {
		t.Fatalf("unknown route = %d %v %v", res.status, res.body, res.header)
	}
}
