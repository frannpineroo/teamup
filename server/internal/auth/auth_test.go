package auth

import (
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

func TestPKCEMatchesRFC7636Example(t *testing.T) {
	// Appendix B of RFC 7636.
	const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"
	const challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
	if got := S256Challenge(verifier); got != challenge {
		t.Fatalf("S256Challenge = %s", got)
	}
	if err := VerifyPKCE(challenge, verifier); err != nil {
		t.Fatalf("VerifyPKCE: %v", err)
	}
	if err := VerifyPKCE(challenge, strings.Replace(verifier, "d", "e", 1)); !errors.Is(err, ErrPKCEMismatch) {
		t.Fatalf("wrong verifier: %v", err)
	}
	if err := VerifyPKCE(challenge, "too-short"); !errors.Is(err, ErrPKCEVerifier) {
		t.Fatalf("short verifier: %v", err)
	}
	for _, m := range []string{"", "plain", "s256"} {
		if err := ValidateChallengeMethod(m); err == nil {
			t.Errorf("method %q accepted", m)
		}
	}
}

func TestRedirectURIIsLoopbackOnly(t *testing.T) {
	ok := []string{"http://127.0.0.1:1/callback", "http://127.0.0.1:65535/callback"}
	bad := []string{
		"http://localhost:8080/callback", "https://127.0.0.1:8080/callback", "http://127.0.0.1/callback",
		"http://127.0.0.1:8080/callback/extra", "http://127.0.0.1:8080/callback?x=1", "http://127.0.0.1.evil.test:80/callback",
		"http://[::1]:8080/callback", "",
	}
	for _, u := range ok {
		if err := ValidateRedirectURI(u); err != nil {
			t.Errorf("%s rejected: %v", u, err)
		}
	}
	for _, u := range bad {
		if err := ValidateRedirectURI(u); err == nil {
			t.Errorf("%s accepted", u)
		}
	}
}

func TestAccessTokens(t *testing.T) {
	issuer := NewTokenIssuer([]byte("0123456789abcdef0123456789abcdef"))
	tok, exp, err := issuer.Issue("user-1", "session-1", []string{"org-1"})
	if err != nil {
		t.Fatal(err)
	}
	if d := time.Until(exp); d < 14*time.Minute || d > AccessTokenTTL {
		t.Fatalf("expiry in %s, want 15 minutes", d)
	}
	claims, err := issuer.Verify(tok)
	if err != nil || claims.UserID() != "user-1" || claims.SessionID() != "session-1" || claims.Orgs[0] != "org-1" {
		t.Fatalf("claims = %+v, %v", claims, err)
	}

	if _, err := NewTokenIssuer([]byte("another-secret-another-secret-00")).Verify(tok); !errors.Is(err, ErrInvalidToken) {
		t.Fatalf("other secret: %v", err)
	}
	expired := issuer.WithClock(func() time.Time { return time.Now().Add(-time.Hour) })
	old, _, _ := expired.Issue("user-1", "s", nil)
	if _, err := issuer.Verify(old); !errors.Is(err, ErrInvalidToken) {
		t.Fatalf("expired token: %v", err)
	}
	none, _ := jwt.NewWithClaims(jwt.SigningMethodNone, jwt.MapClaims{"sub": "user-1", "exp": time.Now().Add(time.Hour).Unix()}).
		SignedString(jwt.UnsafeAllowNoneSignatureType)
	if _, err := issuer.Verify(none); !errors.Is(err, ErrInvalidToken) {
		t.Fatalf("alg=none token: %v", err)
	}
	hs512, _ := jwt.NewWithClaims(jwt.SigningMethodHS512, jwt.MapClaims{"sub": "user-1", "exp": time.Now().Add(time.Hour).Unix()}).
		SignedString([]byte("0123456789abcdef0123456789abcdef"))
	if _, err := issuer.Verify(hs512); !errors.Is(err, ErrInvalidToken) {
		t.Fatalf("HS512 token: %v", err)
	}
	noSub, _ := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims{"exp": time.Now().Add(time.Hour).Unix()}).
		SignedString([]byte("0123456789abcdef0123456789abcdef"))
	if _, err := issuer.Verify(noSub); !errors.Is(err, ErrInvalidToken) {
		t.Fatalf("token without sub: %v", err)
	}
}
