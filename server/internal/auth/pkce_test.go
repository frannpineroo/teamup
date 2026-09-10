package auth

import (
	"crypto/sha256"
	"encoding/base64"
	"testing"
)

func TestValidateRedirectURI(t *testing.T) {
	tests := []struct {
		name        string
		redirectURI string
		wantErr     bool
	}{
		{
			name:        "valid loopback",
			redirectURI: "http://127.0.0.1:8080/callback",
			wantErr:     false,
		},
		{
			name:        "valid loopback different port",
			redirectURI: "http://127.0.0.1:3000/callback",
			wantErr:     false,
		},
		{
			name:        "invalid - localhost instead of 127.0.0.1",
			redirectURI: "http://localhost:8080/callback",
			wantErr:     true,
		},
		{
			name:        "invalid - no port",
			redirectURI: "http://127.0.0.1/callback",
			wantErr:     true,
		},
		{
			name:        "invalid - wrong path",
			redirectURI: "http://127.0.0.1:8080/auth",
			wantErr:     true,
		},
		{
			name:        "invalid - https",
			redirectURI: "https://127.0.0.1:8080/callback",
			wantErr:     true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			err := ValidateRedirectURI(tt.redirectURI)
			if (err != nil) != tt.wantErr {
				t.Errorf("ValidateRedirectURI() error = %v, wantErr %v", err, tt.wantErr)
			}
		})
	}
}

func TestValidateCodeChallenge(t *testing.T) {
	// Generate a valid code challenge
	codeVerifier := "test-verifier-with-sufficient-length-for-pkce"
	h := sha256.New()
	h.Write([]byte(codeVerifier))
	validChallenge := base64.RawURLEncoding.EncodeToString(h.Sum(nil))
	
	tests := []struct {
		name          string
		codeVerifier  string
		codeChallenge string
		wantErr       bool
	}{
		{
			name:          "valid challenge",
			codeVerifier:  codeVerifier,
			codeChallenge: validChallenge,
			wantErr:       false,
		},
		{
			name:          "invalid challenge",
			codeVerifier:  codeVerifier,
			codeChallenge: "invalid-challenge",
			wantErr:       true,
		},
		{
			name:          "wrong verifier",
			codeVerifier:  "wrong-verifier",
			codeChallenge: validChallenge,
			wantErr:       true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			err := ValidateCodeChallenge(tt.codeVerifier, tt.codeChallenge)
			if (err != nil) != tt.wantErr {
				t.Errorf("ValidateCodeChallenge() error = %v, wantErr %v", err, tt.wantErr)
			}
		})
	}
}
