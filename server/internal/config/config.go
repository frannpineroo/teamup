// Package config loads server configuration from the environment with dev-friendly
// defaults. Anything insecure that is defaulted logs a loud warning at startup so a
// production deployment cannot silently inherit it.
package config

import (
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"log/slog"
	"os"
	"strconv"
	"strings"
)

// DevJWTSecret and DevEncryptionKey are used only when the operator has not configured
// real values. Both are constants so tests can assert the warning path.
const (
	DevJWTSecret     = "teamup-dev-insecure-jwt-secret-do-not-use-in-production"
	DevEncryptionKey = "0000000000000000000000000000000000000000000000000000000000000000"
)

type OAuthClient struct {
	ClientID     string
	ClientSecret string
}

func (c OAuthClient) Configured() bool { return c.ClientID != "" && c.ClientSecret != "" }

// SMTPConfig is the mail server for sign-in codes and invitations.
type SMTPConfig struct {
	Host     string
	Port     int
	User     string
	Password string
	From     string
}

// Configured reports whether a mail server is set; without one messages are logged.
func (c SMTPConfig) Configured() bool { return c.Host != "" }

type Config struct {
	Addr          string
	DatabaseURL   string
	JWTSecret     []byte
	EncryptionKey []byte
	GitHub        OAuthClient
	Google        OAuthClient
	PublicURL     string
	CORSOrigins   []string
	SMTP          SMTPConfig

	usingDevJWTSecret     bool
	usingDevEncryptionKey bool
}

// UsingMemStore reports whether the in-memory store will be used.
func (c *Config) UsingMemStore() bool { return c.DatabaseURL == "" }

// OAuthConfigured reports whether at least one real OAuth client is available.
func (c *Config) OAuthConfigured() bool { return c.GitHub.Configured() || c.Google.Configured() }

// Load reads the environment. It never fails on a missing optional value; it only fails
// when a value that is present is malformed.
func Load() (*Config, error) {
	cfg := &Config{
		Addr:        envOr("TEAMUP_ADDR", ":8787"),
		DatabaseURL: os.Getenv("TEAMUP_DB_URL"),
		GitHub: OAuthClient{
			ClientID:     os.Getenv("TEAMUP_GITHUB_CLIENT_ID"),
			ClientSecret: os.Getenv("TEAMUP_GITHUB_CLIENT_SECRET"),
		},
		Google: OAuthClient{
			ClientID:     os.Getenv("TEAMUP_GOOGLE_CLIENT_ID"),
			ClientSecret: os.Getenv("TEAMUP_GOOGLE_CLIENT_SECRET"),
		},
		PublicURL: strings.TrimSuffix(envOr("TEAMUP_PUBLIC_URL", "http://localhost:8787"), "/"),
	}

	secret := os.Getenv("TEAMUP_JWT_SECRET")
	if secret == "" {
		secret = DevJWTSecret
		cfg.usingDevJWTSecret = true
	}
	cfg.JWTSecret = []byte(secret)

	rawKey := os.Getenv("TEAMUP_ENCRYPTION_KEY")
	if rawKey == "" {
		rawKey = DevEncryptionKey
		cfg.usingDevEncryptionKey = true
	}
	key, err := decodeKey(rawKey)
	if err != nil {
		return nil, fmt.Errorf("TEAMUP_ENCRYPTION_KEY: %w", err)
	}
	cfg.EncryptionKey = key

	// With a real database the built-in secrets would make every access token forgeable
	// and every stored provider token readable, so refuse to start instead of warning.
	if !cfg.UsingMemStore() && (cfg.usingDevJWTSecret || cfg.usingDevEncryptionKey) {
		return nil, fmt.Errorf("TEAMUP_DB_URL is set, so TEAMUP_JWT_SECRET and TEAMUP_ENCRYPTION_KEY are required (see .env.example)")
	}
	if !cfg.usingDevJWTSecret && len(cfg.JWTSecret) < 32 {
		return nil, fmt.Errorf("TEAMUP_JWT_SECRET must be at least 32 bytes")
	}

	cfg.SMTP = SMTPConfig{
		Host:     os.Getenv("TEAMUP_SMTP_HOST"),
		User:     os.Getenv("TEAMUP_SMTP_USER"),
		Password: os.Getenv("TEAMUP_SMTP_PASSWORD"),
		From:     os.Getenv("TEAMUP_SMTP_FROM"),
	}
	port, err := strconv.Atoi(envOr("TEAMUP_SMTP_PORT", "587"))
	if err != nil {
		return nil, fmt.Errorf("TEAMUP_SMTP_PORT: %w", err)
	}
	cfg.SMTP.Port = port
	// With a real database people sign in by email, so the codes must actually be sent.
	if !cfg.UsingMemStore() && !cfg.SMTP.Configured() {
		return nil, fmt.Errorf("TEAMUP_SMTP_HOST is required when TEAMUP_DB_URL is set")
	}
	if cfg.SMTP.Configured() && cfg.SMTP.From == "" {
		return nil, fmt.Errorf("TEAMUP_SMTP_FROM is required when TEAMUP_SMTP_HOST is set")
	}

	cfg.CORSOrigins = splitList(envOr("TEAMUP_CORS_ORIGINS",
		"http://localhost:3000,http://127.0.0.1:3000,http://localhost:5173,http://127.0.0.1:5173"))

	return cfg, nil
}

// LogWarnings emits the startup warnings for insecure defaults and dev-only routes.
func (c *Config) LogWarnings(log *slog.Logger) {
	if c.usingDevJWTSecret {
		log.Warn("TEAMUP_JWT_SECRET is not set; using the built-in development secret. " +
			"Tokens signed with it are forgeable. Set TEAMUP_JWT_SECRET before deploying.")
	}
	if c.usingDevEncryptionKey {
		log.Warn("TEAMUP_ENCRYPTION_KEY is not set; using the built-in all-zero development key. " +
			"Provider tokens at rest are effectively unencrypted. Set TEAMUP_ENCRYPTION_KEY before deploying.")
	}
	if c.UsingMemStore() {
		log.Warn("TEAMUP_DB_URL is not set; running against the in-memory store. All data is lost on restart.")
	}
	if !c.SMTP.Configured() {
		log.Warn("email: SMTP not configured, messages are logged")
	}
}

// decodeKey accepts a 32-byte key as hex or base64 (std or raw URL).
func decodeKey(raw string) ([]byte, error) {
	raw = strings.TrimSpace(raw)
	if b, err := hex.DecodeString(raw); err == nil && len(b) == 32 {
		return b, nil
	}
	for _, enc := range []*base64.Encoding{base64.StdEncoding, base64.RawStdEncoding, base64.URLEncoding, base64.RawURLEncoding} {
		if b, err := enc.DecodeString(raw); err == nil && len(b) == 32 {
			return b, nil
		}
	}
	return nil, fmt.Errorf("must be 32 bytes encoded as hex or base64, got %d characters", len(raw))
}

func envOr(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func boolEnv(key string, fallback bool) (bool, error) {
	raw := os.Getenv(key)
	if raw == "" {
		return fallback, nil
	}
	v, err := strconv.ParseBool(raw)
	if err != nil {
		return false, fmt.Errorf("%s: %w", key, err)
	}
	return v, nil
}

func splitList(raw string) []string {
	parts := strings.Split(raw, ",")
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		if p = strings.TrimSpace(p); p != "" {
			out = append(out, p)
		}
	}
	return out
}
