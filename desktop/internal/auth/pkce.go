package auth

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"time"
)

const defaultLoginTimeout = 5 * time.Minute

type callback struct {
	code, state, err string
}

// SignIn runs the PKCE flow of shared/api.md: it opens the system browser at the server's
// start URL, receives the auth code on a 127.0.0.1 loopback listener, checks the state and
// exchanges the code for tokens.
func (c *Client) SignIn(ctx context.Context, provider string) error {
	if c.OpenBrowser == nil {
		return errors.New("auth: no browser opener configured")
	}
	verifier, err := randomString(64)
	if err != nil {
		return err
	}
	state, err := randomString(16)
	if err != nil {
		return err
	}
	sum := sha256.Sum256([]byte(verifier))
	challenge := base64.RawURLEncoding.EncodeToString(sum[:])

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return fmt.Errorf("auth: loopback listener: %w", err)
	}
	results := make(chan callback, 1)
	srv := &http.Server{Handler: loopbackHandler(results), ReadHeaderTimeout: 10 * time.Second}
	go func() { _ = srv.Serve(ln) }()
	// Shutdown, not Close: the handler hands over the callback before it answers the
	// browser, so Close could cut that answer off when sign-in fails right away.
	defer func() {
		sctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		_ = srv.Shutdown(sctx)
	}()

	redirectURI := fmt.Sprintf("http://%s/callback", ln.Addr().String())
	start := c.BaseURL + "/v1/auth/" + url.PathEscape(provider) + "/start?" + url.Values{
		"redirect_uri":          {redirectURI},
		"code_challenge":        {challenge},
		"code_challenge_method": {"S256"},
		"state":                 {state},
	}.Encode()
	if err := c.OpenBrowser(start); err != nil {
		return fmt.Errorf("auth: open browser: %w", err)
	}

	timeout := c.LoginTimeout
	if timeout <= 0 {
		timeout = defaultLoginTimeout
	}
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	var got callback
	select {
	case got = <-results:
	case <-timer.C:
		return errors.New("auth: sign-in timed out")
	case <-ctx.Done():
		return ctx.Err()
	}
	if got.err != "" {
		return &HTTPError{Status: http.StatusUnauthorized, Code: "unauthorized", Message: got.err}
	}
	if subtle.ConstantTimeCompare([]byte(got.state), []byte(state)) != 1 {
		return &HTTPError{Status: http.StatusBadRequest, Code: "bad_request", Message: "state mismatch"}
	}

	tok, err := c.exchange(ctx, mustJSON(map[string]string{
		"grantType": "authorization_code", "code": got.code, "codeVerifier": verifier,
		"deviceId": c.DeviceID, "deviceName": c.DeviceName,
	}))
	if err != nil {
		return err
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.storeLocked(tok)
}

// loopbackHandler delivers the first /callback hit and tells the browser it can close.
func loopbackHandler(results chan<- callback) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /callback", func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		cb := callback{code: q.Get("code"), state: q.Get("state"), err: q.Get("error")}
		if cb.err != "" && q.Get("error_description") != "" {
			cb.err += ": " + q.Get("error_description")
		}
		select {
		case results <- cb:
		default:
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write([]byte("<!doctype html><title>teamup</title><p>You can close this window and return to teamup.</p>"))
	})
	return mux
}

// randomString returns n random bytes as unpadded base64url.
func randomString(n int) (string, error) {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		return "", fmt.Errorf("auth: random: %w", err)
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}
