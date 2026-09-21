package bridge

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"testing"

	"github.com/frannpineroo/teamup/desktop/internal/auth"
)

func TestToError(t *testing.T) {
	cases := []struct {
		name     string
		err      error
		code     string
		mustHide string
	}{
		{"server error keeps its code", &auth.HTTPError{Status: http.StatusForbidden, Code: "forbidden", Message: "not a member"}, "forbidden", ""},
		{"wrapped server error", fmt.Errorf("syncsvc: %w", &auth.HTTPError{Status: 404, Code: "not_found", Message: "x"}), "not_found", ""},
		{"signed out", fmt.Errorf("dial: %w", auth.ErrSignedOut), "unauthorized", ""},
		{"local failure hides its text", errors.New("open /Users/me/Library/teamup.db: permission denied"), "internal", "/Users/me"},
		{"timeout", context.DeadlineExceeded, "internal", ""},
		{"bridge error passes through", &Error{Code: "bad_request", Message: "ops must be a JSON array"}, "bad_request", ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var e *Error
			if !errors.As(toError(tc.err), &e) || e.Code != tc.code {
				t.Fatalf("toError(%v) = %v, want code %q", tc.err, toError(tc.err), tc.code)
			}
			if tc.mustHide != "" && strings.Contains(e.Message, tc.mustHide) {
				t.Fatalf("message leaks %q: %q", tc.mustHide, e.Message)
			}
		})
	}
	if toError(nil) != nil {
		t.Fatal("toError(nil) != nil")
	}
}
