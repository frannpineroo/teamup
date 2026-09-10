package auth

import (
	"testing"
	"time"
)

func TestGenerateAccessToken(t *testing.T) {
	jm := NewJWTManager("test-secret-at-least-32-chars-long", 15*time.Minute)
	
	token, err := jm.GenerateAccessToken("user123", "user@example.com", []string{"org1", "org2"})
	if err != nil {
		t.Fatalf("Failed to generate token: %v", err)
	}
	
	if token == "" {
		t.Fatal("Expected non-empty token")
	}
}

func TestValidateToken(t *testing.T) {
	jm := NewJWTManager("test-secret-at-least-32-chars-long", 15*time.Minute)
	
	token, err := jm.GenerateAccessToken("user123", "user@example.com", []string{"org1"})
	if err != nil {
		t.Fatalf("Failed to generate token: %v", err)
	}
	
	claims, err := jm.ValidateToken(token)
	if err != nil {
		t.Fatalf("Failed to validate token: %v", err)
	}
	
	if claims.UserID != "user123" {
		t.Errorf("Expected UserID user123, got %s", claims.UserID)
	}
	
	if claims.Email != "user@example.com" {
		t.Errorf("Expected email user@example.com, got %s", claims.Email)
	}
	
	if len(claims.Orgs) != 1 || claims.Orgs[0] != "org1" {
		t.Errorf("Expected orgs [org1], got %v", claims.Orgs)
	}
}

func TestValidateTokenExpired(t *testing.T) {
	jm := NewJWTManager("test-secret-at-least-32-chars-long", -1*time.Hour)
	
	token, err := jm.GenerateAccessToken("user123", "user@example.com", nil)
	if err != nil {
		t.Fatalf("Failed to generate token: %v", err)
	}
	
	_, err = jm.ValidateToken(token)
	if err == nil {
		t.Fatal("Expected error for expired token")
	}
}

func TestValidateTokenInvalidSecret(t *testing.T) {
	jm1 := NewJWTManager("secret1-at-least-32-chars-long!!", 15*time.Minute)
	jm2 := NewJWTManager("secret2-at-least-32-chars-long!!", 15*time.Minute)
	
	token, err := jm1.GenerateAccessToken("user123", "user@example.com", nil)
	if err != nil {
		t.Fatalf("Failed to generate token: %v", err)
	}
	
	_, err = jm2.ValidateToken(token)
	if err == nil {
		t.Fatal("Expected error for invalid secret")
	}
}

func TestGenerateRefreshToken(t *testing.T) {
	token1, err := GenerateRefreshToken()
	if err != nil {
		t.Fatalf("Failed to generate refresh token: %v", err)
	}
	
	if token1 == "" {
		t.Fatal("Expected non-empty refresh token")
	}
	
	token2, err := GenerateRefreshToken()
	if err != nil {
		t.Fatalf("Failed to generate refresh token: %v", err)
	}
	
	if token1 == token2 {
		t.Fatal("Expected different refresh tokens")
	}
}
