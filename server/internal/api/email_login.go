package api

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"net"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/frannpineroo/teamup/server/internal/auth"
	"github.com/frannpineroo/teamup/server/internal/crypto"
	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/mail"
	"github.com/frannpineroo/teamup/server/internal/store"
)

const (
	emailCodeTTL = 5 * time.Minute
	// emailCodeRetention is how long code rows stay for the hourly limits; older ones are
	// deleted on each send.
	emailCodeRetention = 24 * time.Hour

	maxCodesPerEmailMinute = 1
	maxCodesPerEmailHour   = 5
	maxCodesPerIPHour      = 20

	maxUserNameLen = 80
)

// crockford is Crockford's base32 alphabet: no I, L, O or U, so a code read aloud or
// copied by hand is not misread.
const crockford = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"

const errInvalidCode = "invalid or expired code"

// newEmailCode returns 8 random Crockford base32 characters, without the dash.
func newEmailCode() (string, error) {
	b := make([]byte, 8)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	out := make([]byte, len(b))
	for i, v := range b {
		out[i] = crockford[int(v)%len(crockford)] // 256 is a multiple of 32: uniform
	}
	return string(out), nil
}

// normalizeEmailCode uppercases a typed code and drops dashes and spaces.
func normalizeEmailCode(raw string) string {
	return strings.Map(func(r rune) rune {
		if r == '-' || r == ' ' || r == '\t' {
			return -1
		}
		return r
	}, strings.ToUpper(raw))
}

// formatEmailCode shows a code as ABCD-EFGH.
func formatEmailCode(code string) string {
	if len(code) != 8 {
		return code
	}
	return code[:4] + "-" + code[4:]
}

func hashEmailCode(email, code string) string {
	sum := sha256.Sum256([]byte(email + ":" + code))
	return hex.EncodeToString(sum[:])
}

func normalizeEmail(raw string) string { return strings.ToLower(strings.TrimSpace(raw)) }

func emailCodeMessage(email, code string) mail.Message {
	shown := formatEmailCode(code)
	return mail.Message{
		To:      email,
		Subject: "Your teamup sign-in code: " + shown,
		Text: "Your teamup sign-in code is:\n\n" + shown + "\n\n" +
			"It expires in 5 minutes.\n\n" +
			"If you didn't try to sign in, ignore this email.\n",
	}
}

// handleAuthMethods is GET /v1/auth/methods: email always, then each configured provider.
func (s *Server) handleAuthMethods(w http.ResponseWriter, _ *http.Request) {
	methods := []string{string(domain.ProviderEmail)}
	for _, p := range []domain.Provider{domain.ProviderGitHub, domain.ProviderGoogle} {
		if _, ok := s.providers[p]; ok {
			methods = append(methods, string(p))
		}
	}
	writeJSON(w, http.StatusOK, map[string][]string{"methods": methods})
}

// handleEmailSend is POST /v1/auth/email/send. It answers 204 whether or not a user has
// the email, so it cannot be used to find out who has an account.
func (s *Server) handleEmailSend(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Email string `json:"email"`
	}
	if !decodeJSON(w, r, &req) {
		return
	}
	email := normalizeEmail(req.Email)
	if !validEmail(email) {
		writeError(w, http.StatusBadRequest, CodeBadRequest, "email is not a valid address")
		return
	}
	ctx := r.Context()
	now := s.now()
	ip := clientIP(r)

	limits := []struct {
		count   func() (int, error)
		max     int
		message string
	}{
		{func() (int, error) { return s.store.CountEmailLoginCodes(ctx, email, now.Add(-time.Minute)) },
			maxCodesPerEmailMinute, "too many codes requested; try again in 1 minute"},
		{func() (int, error) { return s.store.CountEmailLoginCodes(ctx, email, now.Add(-time.Hour)) },
			maxCodesPerEmailHour, "too many codes requested; try again in 1 hour"},
		{func() (int, error) { return s.store.CountEmailLoginCodesByIP(ctx, ip, now.Add(-time.Hour)) },
			maxCodesPerIPHour, "too many codes requested; try again in 1 hour"},
	}
	for _, l := range limits {
		n, err := l.count()
		if err != nil {
			s.internal(w, r, err)
			return
		}
		if n >= l.max {
			writeError(w, http.StatusTooManyRequests, CodeRateLimited, l.message)
			return
		}
	}

	if err := s.store.DeleteEmailLoginCodesBefore(ctx, now.Add(-emailCodeRetention)); err != nil {
		s.internal(w, r, err)
		return
	}
	if err := s.store.ConsumeEmailLoginCodes(ctx, email, now); err != nil {
		s.internal(w, r, err)
		return
	}
	code, err := newEmailCode()
	if err != nil {
		s.internal(w, r, err)
		return
	}
	id, err := crypto.RandomID("elc")
	if err != nil {
		s.internal(w, r, err)
		return
	}
	row := &domain.EmailLoginCode{ID: id, Email: email, CodeHash: hashEmailCode(email, code), IP: ip,
		ExpiresAt: now.Add(emailCodeTTL), CreatedAt: now}
	if err := s.store.CreateEmailLoginCode(ctx, row); err != nil {
		s.internal(w, r, err)
		return
	}
	// The row stays when sending fails: it still counts for the limits.
	if err := s.mailer.Send(ctx, emailCodeMessage(email, code)); err != nil {
		s.log.ErrorContext(ctx, "email code send failed", "err", err)
		writeError(w, http.StatusInternalServerError, CodeInternal, "could not send the email")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// clientIP is the RemoteAddr host. X-Forwarded-For is not trusted: there is no proxy
// configuration yet.
func clientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

// grantEmailCode is the email_code grant of POST /v1/auth/token.
func (s *Server) grantEmailCode(w http.ResponseWriter, r *http.Request, req tokenRequest) {
	ctx := r.Context()
	if req.DeviceID == "" || len(req.DeviceID) > maxDeviceFieldLen || len(req.DeviceName) > maxDeviceFieldLen {
		writeError(w, http.StatusBadRequest, CodeBadRequest, "deviceId is required; deviceId and deviceName are at most 200 characters")
		return
	}
	email := normalizeEmail(req.Email)
	if email == "" {
		writeError(w, http.StatusBadRequest, CodeBadRequest, "email and code are required")
		return
	}
	now := s.now()
	row, err := s.store.LatestEmailLoginCode(ctx, email, now)
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusBadRequest, CodeInvalidCode, errInvalidCode)
		return
	} else if err != nil {
		s.internal(w, r, err)
		return
	}
	if !crypto.ConstantTimeEqual(row.CodeHash, hashEmailCode(email, normalizeEmailCode(req.Code))) {
		if err := s.store.AddEmailLoginAttempt(ctx, row.ID); err != nil && !errors.Is(err, store.ErrConflict) {
			s.internal(w, r, err)
			return
		}
		writeError(w, http.StatusBadRequest, CodeInvalidCode, errInvalidCode)
		return
	}

	// Linking rule (shared/api.md): the identity's owner, else the user with this email,
	// else a new user, which needs a name.
	identity, err := s.store.GetIdentity(ctx, domain.ProviderEmail, email)
	if err != nil && !errors.Is(err, store.ErrNotFound) {
		s.internal(w, r, err)
		return
	}
	var user *domain.User
	if identity != nil {
		user, err = s.store.GetUser(ctx, identity.UserID)
	} else {
		user, err = s.store.GetUserByEmail(ctx, email)
	}
	if err != nil && !errors.Is(err, store.ErrNotFound) {
		s.internal(w, r, err)
		return
	}
	name := strings.TrimSpace(req.Name)
	if user == nil {
		if name == "" {
			// Neither consumed nor charged: the app asks for the name and repeats the call.
			writeError(w, http.StatusBadRequest, CodeNameRequired, "name is required for a new account")
			return
		}
		if utf8.RuneCountInString(name) > maxUserNameLen {
			writeError(w, http.StatusBadRequest, CodeBadRequest, fmt.Sprintf("name must be at most %d characters", maxUserNameLen))
			return
		}
	}

	// Consume before creating anything: of two concurrent redeems only one gets here.
	if err := s.store.ConsumeEmailLoginCode(ctx, row.ID, now); errors.Is(err, store.ErrConflict) || errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusBadRequest, CodeInvalidCode, errInvalidCode)
		return
	} else if err != nil {
		s.internal(w, r, err)
		return
	}
	if user == nil {
		user, err = s.createUser(ctx, email, &auth.Profile{Name: name}, now)
		if errors.Is(err, store.ErrConflict) {
			// Someone signed in with this email by another method meanwhile.
			user, err = s.store.GetUserByEmail(ctx, email)
		}
		if err != nil {
			s.internal(w, r, err)
			return
		}
	}

	next := &domain.Identity{UserID: user.ID, Provider: domain.ProviderEmail, ProviderUserID: email,
		CreatedAt: now, UpdatedAt: now}
	if identity != nil {
		next.ID = identity.ID
	} else if next.ID, err = crypto.RandomID("idn"); err != nil {
		s.internal(w, r, err)
		return
	}
	if err := s.store.UpsertIdentity(ctx, next); err != nil {
		s.internal(w, r, err)
		return
	}
	s.issueSession(w, r, user, req.DeviceID, ptrIfNonEmpty(req.DeviceName), nil)
}
