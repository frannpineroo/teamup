package auth

import (
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"regexp"
)

var (
	// ErrPKCEMismatch means the verifier does not hash to the stored challenge.
	ErrPKCEMismatch = errors.New("auth: code_verifier does not match code_challenge")
	// ErrPKCEMethod means a method other than S256 was requested. Plain is not accepted.
	ErrPKCEMethod = errors.New("auth: only code_challenge_method=S256 is supported")
	// ErrPKCEVerifier means the verifier is outside RFC 7636's 43-128 character range or
	// contains characters outside the unreserved set.
	ErrPKCEVerifier = errors.New("auth: malformed code_verifier")
	// ErrRedirectURI means the redirect target is not a loopback callback.
	ErrRedirectURI = errors.New("auth: redirect_uri must be http://127.0.0.1:<port>/callback")
)

// verifierPattern is RFC 7636's unreserved set, 43-128 characters.
var verifierPattern = regexp.MustCompile(`^[A-Za-z0-9\-._~]{43,128}$`)

// loopbackRedirect is the only redirect the desktop client may use, per api.md. Binding
// the flow to a loopback listener the client already owns is what makes a public client
// with no secret safe.
var loopbackRedirect = regexp.MustCompile(`^http://127\.0\.0\.1:\d+/callback$`)

// ValidateRedirectURI enforces the loopback rule.
func ValidateRedirectURI(uri string) error {
	if !loopbackRedirect.MatchString(uri) {
		return ErrRedirectURI
	}
	return nil
}

// S256Challenge derives the challenge from a verifier the way the client should have.
func S256Challenge(verifier string) string {
	sum := sha256.Sum256([]byte(verifier))
	return base64.RawURLEncoding.EncodeToString(sum[:])
}

// VerifyPKCE checks a verifier against a stored S256 challenge in constant time.
func VerifyPKCE(challenge, verifier string) error {
	if !verifierPattern.MatchString(verifier) {
		return ErrPKCEVerifier
	}
	computed := S256Challenge(verifier)
	if subtle.ConstantTimeCompare([]byte(computed), []byte(challenge)) != 1 {
		return ErrPKCEMismatch
	}
	return nil
}

// ValidateChallengeMethod accepts only S256. An empty method is rejected rather than
// defaulted, so a client cannot silently fall back to `plain`.
func ValidateChallengeMethod(method string) error {
	if method != "S256" {
		return ErrPKCEMethod
	}
	return nil
}
