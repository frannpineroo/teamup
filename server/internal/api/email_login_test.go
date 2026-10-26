package api_test

import (
	"errors"
	"net/http"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/frannpineroo/teamup/server/internal/auth"
	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/testfixture"
)

const fixtureEmail = testfixture.DefaultUserID + "@teamup.dev"

func wantCode(t *testing.T, res result, status int, code string) {
	t.Helper()
	if res.status != status || errorCode(res) != code {
		t.Fatalf("got %d %v, want %d %s", res.status, res.body, status, code)
	}
}

func TestAuthMethods(t *testing.T) {
	h := newHarness(t, false)
	res := h.expect(h.do("GET", "/v1/auth/methods", "", nil), http.StatusOK)
	if got := res.body["methods"]; !reflect.DeepEqual(got, []any{"email"}) {
		t.Fatalf("methods without OAuth = %v", got)
	}
	wantCode(t, h.do("GET", "/v1/auth/google/start?"+startQuery(auth.S256Challenge(verifier), "S256"), "", nil),
		http.StatusNotFound, "not_found")

	h = newHarness(t, true)
	res = h.expect(h.do("GET", "/v1/auth/methods", "", nil), http.StatusOK)
	if got := res.body["methods"]; !reflect.DeepEqual(got, []any{"email", "github"}) {
		t.Fatalf("methods with GitHub = %v", got)
	}
}

func TestEmailSignInExistingUser(t *testing.T) {
	h := newHarness(t, false)
	if res := h.expect(h.sendCode(fixtureEmail), http.StatusNoContent); res.body != nil {
		t.Fatalf("send body = %v", res.body)
	}
	if n := len(h.mail.messages()); n != 1 {
		t.Fatalf("messages = %d, want 1", n)
	}
	code := h.lastCode(fixtureEmail)
	res := h.expect(h.verifyCode(fixtureEmail, code, ""), http.StatusOK)
	if str(res.body, "user", "id") != testfixture.DefaultUserID || str(res.body, "refreshToken") == "" {
		t.Fatalf("token response = %v", res.body)
	}
	identity, err := h.store.GetIdentity(ctx, domain.ProviderEmail, fixtureEmail)
	if err != nil || identity.UserID != testfixture.DefaultUserID {
		t.Fatalf("email identity = %+v, %v", identity, err)
	}
	wantCode(t, h.verifyCode(fixtureEmail, code, ""), http.StatusBadRequest, "invalid_code")
}

func TestEmailSignInNewUserNeedsName(t *testing.T) {
	h := newHarness(t, false)
	h.expect(h.sendCode("new@example.com"), http.StatusNoContent)
	code := h.lastCode("new@example.com")

	wantCode(t, h.verifyCode("new@example.com", code, ""), http.StatusBadRequest, "name_required")
	wantCode(t, h.verifyCode("new@example.com", code, "   "), http.StatusBadRequest, "name_required")
	wantCode(t, h.verifyCode("new@example.com", code, strings.Repeat("a", 81)), http.StatusBadRequest, "bad_request")
	// None of the above consumed the code or charged an attempt.
	res := h.expect(h.verifyCode("new@example.com", code, "New Person"), http.StatusOK)
	if str(res.body, "user", "name") != "New Person" || str(res.body, "user", "initials") != "NP" ||
		str(res.body, "user", "email") != "new@example.com" {
		t.Fatalf("new user = %v", res.body["user"])
	}
}

func TestEmailCodeNormalization(t *testing.T) {
	h := newHarness(t, false)
	h.expect(h.sendCode(" "+strings.ToUpper(fixtureEmail[:1])+fixtureEmail[1:]+" "), http.StatusNoContent)
	code := strings.ReplaceAll(h.lastCode(fixtureEmail), "-", "")
	typed := strings.ToLower(code[:4]) + " " + strings.ToLower(code[4:])
	res := h.expect(h.verifyCode(fixtureEmail, typed, ""), http.StatusOK)
	if str(res.body, "user", "id") != testfixture.DefaultUserID {
		t.Fatalf("user = %v", res.body["user"])
	}
}

func TestEmailCodeWrongThreeTimes(t *testing.T) {
	h := newHarness(t, false)
	h.expect(h.sendCode(fixtureEmail), http.StatusNoContent)
	code := h.lastCode(fixtureEmail)
	for range 3 {
		wantCode(t, h.verifyCode(fixtureEmail, "0000-0000", ""), http.StatusBadRequest, "invalid_code")
	}
	wantCode(t, h.verifyCode(fixtureEmail, code, ""), http.StatusBadRequest, "invalid_code")
}

func TestEmailCodeExpired(t *testing.T) {
	h := newHarness(t, false)
	h.expect(h.sendCode(fixtureEmail), http.StatusNoContent)
	code := h.lastCode(fixtureEmail)
	h.now = h.now.Add(5 * time.Minute)
	wantCode(t, h.verifyCode(fixtureEmail, code, ""), http.StatusBadRequest, "invalid_code")
}

func TestEmailCodeReplacedByNewer(t *testing.T) {
	h := newHarness(t, false)
	h.expect(h.sendCode(fixtureEmail), http.StatusNoContent)
	first := h.lastCode(fixtureEmail)
	h.now = h.now.Add(61 * time.Second)
	h.expect(h.sendCode(fixtureEmail), http.StatusNoContent)
	second := h.lastCode(fixtureEmail)
	wantCode(t, h.verifyCode(fixtureEmail, first, ""), http.StatusBadRequest, "invalid_code")
	h.expect(h.verifyCode(fixtureEmail, second, ""), http.StatusOK)
}

func TestEmailSendRateLimits(t *testing.T) {
	h := newHarness(t, false)
	h.expect(h.sendCode(fixtureEmail), http.StatusNoContent)
	res := h.sendCode(fixtureEmail)
	wantCode(t, res, http.StatusTooManyRequests, "rate_limited")
	if !strings.Contains(str(res.body, "error", "message"), "try again in 1 minute") {
		t.Fatalf("minute limit message = %v", res.body)
	}
	if n := len(h.mail.messages()); n != 1 {
		t.Fatalf("a limited send must not mail: %d messages", n)
	}
	for range 4 {
		h.now = h.now.Add(61 * time.Second)
		h.expect(h.sendCode(fixtureEmail), http.StatusNoContent)
	}
	h.now = h.now.Add(61 * time.Second)
	res = h.sendCode(fixtureEmail)
	wantCode(t, res, http.StatusTooManyRequests, "rate_limited")
	if !strings.Contains(str(res.body, "error", "message"), "try again in 1 hour") {
		t.Fatalf("hour limit message = %v", res.body)
	}

	// Per IP: every request in the harness comes from 127.0.0.1.
	h = newHarness(t, false)
	stale := &domain.EmailLoginCode{ID: "elc-stale", Email: "old@example.com", CodeHash: "x", IP: "127.0.0.1",
		ExpiresAt: h.now.Add(-25*time.Hour + emailTTL), CreatedAt: h.now.Add(-25 * time.Hour)}
	if err := h.store.CreateEmailLoginCode(ctx, stale); err != nil {
		t.Fatal(err)
	}
	for i := range 20 {
		h.expect(h.sendCode("user"+string(rune('a'+i))+"@example.com"), http.StatusNoContent)
	}
	wantCode(t, h.sendCode("other@example.com"), http.StatusTooManyRequests, "rate_limited")
	if n, err := h.store.CountEmailLoginCodes(ctx, "old@example.com", time.Time{}); err != nil || n != 0 {
		t.Fatalf("a 25-hour-old code must be deleted: %d, %v", n, err)
	}
}

const emailTTL = 5 * time.Minute

func TestEmailSendSameAnswerForUnknownEmail(t *testing.T) {
	h := newHarness(t, false)
	known := h.expect(h.sendCode(fixtureEmail), http.StatusNoContent)
	unknown := h.expect(h.sendCode("nobody@example.com"), http.StatusNoContent)
	if known.body != nil || unknown.body != nil {
		t.Fatalf("bodies differ: %v / %v", known.body, unknown.body)
	}
}

func TestEmailSendMailFailure(t *testing.T) {
	h := newHarness(t, false)
	h.mail.fail = errors.New("smtp down")
	wantCode(t, h.sendCode(fixtureEmail), http.StatusInternalServerError, "internal")
	h.mail.fail = nil
	// The row stayed, so it counts for the minute limit.
	wantCode(t, h.sendCode(fixtureEmail), http.StatusTooManyRequests, "rate_limited")
}

func TestEmailSendRejectsBadEmail(t *testing.T) {
	h := newHarness(t, false)
	wantCode(t, h.sendCode("nope"), http.StatusBadRequest, "bad_request")
}

func TestEmailAndGitHubLinkSameUser(t *testing.T) {
	h := newHarness(t, true)
	h.expect(h.sendCode("new@example.com"), http.StatusNoContent)
	byEmail := h.expect(h.verifyCode("new@example.com", h.lastCode("new@example.com"), "New Person"), http.StatusOK)
	byGitHub := h.expect(h.redeem(h.authorize(), verifier), http.StatusOK)
	if id := str(byEmail.body, "user", "id"); id == "" || id != str(byGitHub.body, "user", "id") {
		t.Fatalf("email %v and GitHub %v must be the same user", byEmail.body["user"], byGitHub.body["user"])
	}

	h = newHarness(t, true)
	byGitHub = h.expect(h.redeem(h.authorize(), verifier), http.StatusOK)
	h.expect(h.sendCode("new@example.com"), http.StatusNoContent)
	byEmail = h.expect(h.verifyCode("new@example.com", h.lastCode("new@example.com"), "Another Name"), http.StatusOK)
	if str(byEmail.body, "user", "id") != str(byGitHub.body, "user", "id") || str(byEmail.body, "user", "name") != "New Person" {
		t.Fatalf("GitHub %v then email %v must be the same user, name kept", byGitHub.body["user"], byEmail.body["user"])
	}
}

func TestEmailCodeConcurrentRedeem(t *testing.T) {
	h := newHarness(t, false)
	h.expect(h.sendCode(fixtureEmail), http.StatusNoContent)
	code := h.lastCode(fixtureEmail)
	results := make([]result, 2)
	var wg sync.WaitGroup
	for i := range results {
		wg.Add(1)
		go func() {
			defer wg.Done()
			results[i] = h.verifyCode(fixtureEmail, code, "")
		}()
	}
	wg.Wait()
	ok, invalid := 0, 0
	for _, res := range results {
		switch {
		case res.status == http.StatusOK:
			ok++
		case res.status == http.StatusBadRequest && errorCode(res) == "invalid_code":
			invalid++
		}
	}
	if ok != 1 || invalid != 1 {
		t.Fatalf("concurrent redeems = %+v", results)
	}
}
