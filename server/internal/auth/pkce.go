package auth

import (
	"crypto/sha256"
	"encoding/base64"
	"fmt"
	"regexp"
)

var loopbackRedirectPattern = regexp.MustCompile(`^http://127\.0\.0\.1:\d+/callback$`)

func ValidateRedirectURI(redirectURI string) error {
	if !loopbackRedirectPattern.MatchString(redirectURI) {
		return fmt.Errorf("invalid redirect_uri: must match ^http://127\\.0\\.0\\.1:\\d+/callback$")
	}
	return nil
}

func ValidateCodeChallenge(codeVerifier, codeChallenge string) error {
	h := sha256.New()
	h.Write([]byte(codeVerifier))
	computed := base64.RawURLEncoding.EncodeToString(h.Sum(nil))
	
	if computed != codeChallenge {
		return fmt.Errorf("code challenge verification failed")
	}
	
	return nil
}
