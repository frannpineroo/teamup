// Package auth implements the OAuth broker with PKCE, access-token issuance and the
// rotating refresh-token chain described in shared/api.md.
package auth

import (
	"errors"
	"fmt"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

// AccessTokenTTL is fixed by the contract: 15 minutes.
const AccessTokenTTL = 15 * time.Minute

// ErrInvalidToken is returned for anything wrong with a presented access token:
// bad signature, wrong algorithm, expired, or malformed. Callers must not distinguish
// between them for the client's benefit.
var ErrInvalidToken = errors.New("auth: invalid access token")

// Claims is the access-token payload: sub, sid, orgs, iat, exp.
type Claims struct {
	Orgs []string `json:"orgs"`
	jwt.RegisteredClaims
}

// UserID is the `sub` claim.
func (c *Claims) UserID() string { return c.Subject }

// SessionID is the `sid` claim: the device session the token was minted for, so a
// revoked chain can be detected without a database read on every request.
func (c *Claims) SessionID() string { return c.ID }

// TokenIssuer mints and verifies HS256 access tokens.
type TokenIssuer struct {
	secret []byte
	now    func() time.Time
}

func NewTokenIssuer(secret []byte) *TokenIssuer {
	return &TokenIssuer{secret: secret, now: func() time.Time { return time.Now().UTC() }}
}

// WithClock replaces the clock; tests use it to force expiry.
func (t *TokenIssuer) WithClock(now func() time.Time) *TokenIssuer {
	return &TokenIssuer{secret: t.secret, now: now}
}

// Issue returns a signed access token and the instant it expires.
func (t *TokenIssuer) Issue(userID, sessionID string, orgs []string) (string, time.Time, error) {
	if orgs == nil {
		orgs = []string{}
	}
	now := t.now()
	exp := now.Add(AccessTokenTTL)
	claims := &Claims{
		Orgs: orgs,
		RegisteredClaims: jwt.RegisteredClaims{
			Subject:   userID,
			ID:        sessionID,
			IssuedAt:  jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(exp),
		},
	}
	signed, err := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString(t.secret)
	if err != nil {
		return "", time.Time{}, fmt.Errorf("auth: sign access token: %w", err)
	}
	return signed, exp, nil
}

// Verify parses and validates a token. The signing method is pinned to HS256 so a token
// cannot be presented with alg=none or an asymmetric algorithm.
func (t *TokenIssuer) Verify(token string) (*Claims, error) {
	claims := &Claims{}
	parsed, err := jwt.ParseWithClaims(token, claims, func(tok *jwt.Token) (any, error) {
		if _, ok := tok.Method.(*jwt.SigningMethodHMAC); !ok {
			return nil, fmt.Errorf("unexpected signing method %v", tok.Header["alg"])
		}
		return t.secret, nil
	},
		jwt.WithValidMethods([]string{jwt.SigningMethodHS256.Alg()}),
		jwt.WithTimeFunc(t.now),
	)
	if err != nil {
		return nil, fmt.Errorf("%w: %v", ErrInvalidToken, err)
	}
	if !parsed.Valid {
		return nil, ErrInvalidToken
	}
	if claims.Subject == "" {
		return nil, fmt.Errorf("%w: missing sub", ErrInvalidToken)
	}
	return claims, nil
}
