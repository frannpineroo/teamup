package auth

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func githubStub(t *testing.T, emails []map[string]any) *GitHubProvider {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/user":
			_ = json.NewEncoder(w).Encode(map[string]any{"id": 7, "login": "someone", "name": "Some One",
				"email": "public@example.com", "avatar_url": ""})
		case "/user/emails":
			_ = json.NewEncoder(w).Encode(emails)
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(srv.Close)
	p := NewGitHubProvider("id", "secret", "http://server.test/v1/auth/github/callback", srv.Client())
	p.UserEndpoint = srv.URL + "/user"
	p.EmailsEndpoint = srv.URL + "/user/emails"
	return p
}

func TestGitHubProfileUsesVerifiedPrimaryEmail(t *testing.T) {
	p := githubStub(t, []map[string]any{
		{"email": "public@example.com", "primary": false, "verified": true},
		{"email": "Main@example.com", "primary": true, "verified": true},
	})
	prof, err := p.FetchProfile(context.Background(), &TokenSet{AccessToken: "tok"})
	if err != nil {
		t.Fatal(err)
	}
	if prof.Email != "main@example.com" || prof.ProviderUserID != "7" || prof.Login != "someone" {
		t.Fatalf("profile = %+v", prof)
	}

	p = githubStub(t, []map[string]any{
		{"email": "public@example.com", "primary": false, "verified": true},
		{"email": "main@example.com", "primary": true, "verified": false},
	})
	if _, err := p.FetchProfile(context.Background(), &TokenSet{AccessToken: "tok"}); err == nil {
		t.Fatal("an unverified primary email was accepted")
	}
}
