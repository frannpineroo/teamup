package auth_test

import (
	"context"
	"errors"
	"net/http"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/frannpineroo/teamup/desktop/internal/auth"
	"github.com/frannpineroo/teamup/desktop/internal/fakeserver"
)

var ctx = context.Background()

func newClient(srv *fakeserver.Server, kc auth.Keychain) *auth.Client {
	return &auth.Client{
		BaseURL:      srv.URL,
		HTTP:         srv.Client(),
		Keychain:     kc,
		DeviceID:     "dev-test",
		DeviceName:   "test machine",
		LoginTimeout: 5 * time.Second,
	}
}

// browser returns an OpenBrowser that follows the redirect in the background. The test
// waits for it before finishing, so a late failure is reported instead of panicking.
func browser(t *testing.T) func(string) error {
	var wg sync.WaitGroup
	t.Cleanup(wg.Wait)
	return func(u string) error {
		wg.Add(1)
		go func() {
			defer wg.Done()
			followRedirect(t, u)
		}()
		return nil
	}
}

// followRedirect plays the system browser: it opens the start URL, lets the server
// redirect, and delivers that redirect to the loopback listener.
func followRedirect(t *testing.T, startURL string) {
	browser := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	resp, err := browser.Get(startURL)
	if err != nil {
		t.Errorf("start: %v", err)
		return
	}
	resp.Body.Close()
	loc := resp.Header.Get("Location")
	if resp.StatusCode != http.StatusFound || loc == "" {
		t.Errorf("start answered %d, location %q", resp.StatusCode, loc)
		return
	}
	cb, err := http.Get(loc)
	if err != nil {
		t.Errorf("loopback: %v", err)
		return
	}
	cb.Body.Close()
}

func signIn(t *testing.T, srv *fakeserver.Server, kc auth.Keychain) *auth.Client {
	t.Helper()
	c := newClient(srv, kc)
	c.OpenBrowser = browser(t)
	if err := c.SignIn(ctx, "github"); err != nil {
		t.Fatal(err)
	}
	return c
}

func TestSignInPKCE(t *testing.T) {
	srv := fakeserver.New(t)
	kc := &auth.MemKeychain{}
	signIn(t, srv, kc)
	if tok, _ := kc.Get(); tok == "" {
		t.Fatal("refresh token not stored")
	}
	if got := srv.LastChallengeMethod(); got != "S256" {
		t.Fatalf("challenge method %q", got)
	}
}

func TestSignInRejectsStateMismatch(t *testing.T) {
	srv := fakeserver.New(t)
	srv.SetTamperState(true)
	kc := &auth.MemKeychain{}
	c := newClient(srv, kc)
	c.OpenBrowser = browser(t)
	err := c.SignIn(ctx, "github")
	var he *auth.HTTPError
	if !errors.As(err, &he) || he.Code != "bad_request" {
		t.Fatalf("state mismatch = %v, want bad_request", err)
	}
	if _, err := kc.Get(); !errors.Is(err, auth.ErrNoToken) {
		t.Fatal("token stored despite state mismatch")
	}
}

func TestRefreshRotatesKeychain(t *testing.T) {
	srv := fakeserver.New(t)
	kc := &auth.MemKeychain{}
	if err := kc.Set(srv.IssueRefreshToken()); err != nil {
		t.Fatal(err)
	}
	c := newClient(srv, kc)
	before, _ := kc.Get()
	if ok, err := c.Restore(ctx); !ok || err != nil {
		t.Fatalf("restore = %v, %v", ok, err)
	}
	after, _ := kc.Get()
	if after == before || after == "" {
		t.Fatalf("refresh token not rotated in keychain: %q -> %q", before, after)
	}
	if srv.Rotations() != 1 {
		t.Fatalf("rotations = %d", srv.Rotations())
	}
}

func TestDoRefreshesOn401(t *testing.T) {
	srv := fakeserver.New(t)
	kc := &auth.MemKeychain{}
	if err := kc.Set(srv.IssueRefreshToken()); err != nil {
		t.Fatal(err)
	}
	c := newClient(srv, kc)
	if ok, err := c.Restore(ctx); !ok || err != nil {
		t.Fatalf("restore = %v, %v", ok, err)
	}
	srv.ExpireAccessTokens()
	if _, err := c.Me(ctx); err != nil {
		t.Fatalf("me after expiry: %v", err)
	}
	if srv.Rotations() != 2 {
		t.Fatalf("rotations = %d, want 2 (restore + one refresh on 401)", srv.Rotations())
	}
}

func TestRestoreWithRevokedTokenSignsOut(t *testing.T) {
	srv := fakeserver.New(t)
	kc := &auth.MemKeychain{}
	if err := kc.Set("revoked"); err != nil {
		t.Fatal(err)
	}
	c := newClient(srv, kc)
	if ok, err := c.Restore(ctx); ok || err != nil {
		t.Fatalf("restore = %v, %v, want false, nil", ok, err)
	}
	if _, err := kc.Get(); !errors.Is(err, auth.ErrNoToken) {
		t.Fatal("revoked token left in keychain")
	}
}

func TestSignOutRevokesAndClears(t *testing.T) {
	srv := fakeserver.New(t)
	kc := &auth.MemKeychain{}
	c := signIn(t, srv, kc)
	stored, _ := kc.Get()
	if err := c.SignOut(ctx); err != nil {
		t.Fatal(err)
	}
	if !slices.Contains(srv.LoggedOut(), stored) {
		t.Fatalf("logout saw %v, want %q", srv.LoggedOut(), stored)
	}
	if _, err := kc.Get(); !errors.Is(err, auth.ErrNoToken) {
		t.Fatal("keychain not cleared")
	}
	if _, err := c.AccessToken(ctx); !errors.Is(err, auth.ErrSignedOut) {
		t.Fatalf("access token after sign-out = %v, want ErrSignedOut", err)
	}
}

func TestEmailVerifyStoresRefreshToken(t *testing.T) {
	srv := fakeserver.New(t)
	kc := &auth.MemKeychain{}
	c := newClient(srv, kc)
	if err := c.EmailVerify(ctx, "user@example.com", fakeserver.EmailCode, ""); err != nil {
		t.Fatal(err)
	}
	if tok, _ := kc.Get(); tok == "" {
		t.Fatal("refresh token not stored")
	}
	if tok, err := c.AccessToken(ctx); err != nil || tok == "" {
		t.Fatalf("access token = %q, %v", tok, err)
	}

	err := newClient(srv, &auth.MemKeychain{}).EmailVerify(ctx, "user@example.com", "WXYZ-WXYZ", "")
	var he *auth.HTTPError
	if !errors.As(err, &he) || he.Code != "invalid_code" {
		t.Fatalf("wrong code = %v", err)
	}
}
