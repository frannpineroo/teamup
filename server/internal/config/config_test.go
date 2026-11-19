package config

import (
	"strings"
	"testing"
	"time"
)

func clearEnv(t *testing.T) {
	for _, k := range []string{"TEAMUP_ADDR", "TEAMUP_DB_URL", "TEAMUP_JWT_SECRET", "TEAMUP_ENCRYPTION_KEY",
		"TEAMUP_GITHUB_CLIENT_ID", "TEAMUP_GITHUB_CLIENT_SECRET", "TEAMUP_GOOGLE_CLIENT_ID", "TEAMUP_GOOGLE_CLIENT_SECRET",
		"TEAMUP_PUBLIC_URL", "TEAMUP_CORS_ORIGINS", "TEAMUP_SMTP_HOST", "TEAMUP_SMTP_PORT", "TEAMUP_SMTP_USER",
		"TEAMUP_SMTP_PASSWORD", "TEAMUP_SMTP_FROM"} {
		t.Setenv(k, "")
	}
}

func TestMemstoreDefaults(t *testing.T) {
	clearEnv(t)
	cfg, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if !cfg.UsingMemStore() || cfg.Addr != ":8788" || cfg.SMTP.Configured() {
		t.Fatalf("defaults = %+v", cfg)
	}
}

func TestDatabaseRequiresSMTP(t *testing.T) {
	clearEnv(t)
	t.Setenv("TEAMUP_DB_URL", "postgres://example")
	t.Setenv("TEAMUP_JWT_SECRET", strings.Repeat("s", 40))
	t.Setenv("TEAMUP_ENCRYPTION_KEY", strings.Repeat("ab", 32))
	if _, err := Load(); err == nil || err.Error() != "TEAMUP_SMTP_HOST is required when TEAMUP_DB_URL is set" {
		t.Fatalf("database without SMTP: err = %v", err)
	}

	t.Setenv("TEAMUP_SMTP_HOST", "127.0.0.1")
	if _, err := Load(); err == nil || err.Error() != "TEAMUP_SMTP_FROM is required when TEAMUP_SMTP_HOST is set" {
		t.Fatalf("SMTP without from: err = %v", err)
	}

	t.Setenv("TEAMUP_SMTP_FROM", "teamup@localhost")
	cfg, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.SMTP.Port != 587 || !cfg.SMTP.Configured() {
		t.Fatalf("SMTP config = %+v", cfg.SMTP)
	}

	t.Setenv("TEAMUP_SMTP_PORT", "nope")
	if _, err := Load(); err == nil {
		t.Fatal("non-numeric SMTP port accepted")
	}
}

func TestDatabaseRequiresRealSecrets(t *testing.T) {
	clearEnv(t)
	t.Setenv("TEAMUP_DB_URL", "postgres://example")
	if _, err := Load(); err == nil || !strings.Contains(err.Error(), "TEAMUP_JWT_SECRET") {
		t.Fatalf("dev secrets with a database: err = %v", err)
	}

	t.Setenv("TEAMUP_JWT_SECRET", strings.Repeat("s", 40))
	if _, err := Load(); err == nil {
		t.Fatal("missing encryption key with a database was accepted")
	}

	t.Setenv("TEAMUP_ENCRYPTION_KEY", strings.Repeat("ab", 32))
	t.Setenv("TEAMUP_SMTP_HOST", "127.0.0.1")
	t.Setenv("TEAMUP_SMTP_FROM", "teamup@localhost")
	cfg, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.UsingMemStore() {
		t.Fatalf("database config = %+v", cfg)
	}
}

func TestShortJWTSecretRejected(t *testing.T) {
	clearEnv(t)
	t.Setenv("TEAMUP_JWT_SECRET", "short")
	if _, err := Load(); err == nil {
		t.Fatal("short secret accepted")
	}
}

func TestEncryptionKeyEncodings(t *testing.T) {
	clearEnv(t)
	for _, key := range []string{strings.Repeat("0f", 32), "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8="} {
		t.Setenv("TEAMUP_ENCRYPTION_KEY", key)
		if _, err := Load(); err != nil {
			t.Errorf("key %q: %v", key, err)
		}
	}
	t.Setenv("TEAMUP_ENCRYPTION_KEY", "too-short")
	if _, err := Load(); err == nil {
		t.Fatal("malformed key accepted")
	}
}

func TestLoadLLMConfig(t *testing.T) {
	clearEnv(t)
	for _, k := range []string{"TEAMUP_LLM_PROVIDER", "TEAMUP_LLM_API_KEY", "TEAMUP_LLM_MODEL", "TEAMUP_LLM_SEND_CODE", "TEAMUP_SUMMARY_DEBOUNCE"} {
		t.Setenv(k, "")
	}
	cfg, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.LLM.Provider != "" || cfg.LLM.Model != "claude-opus-5-5" || cfg.LLM.SendCode || cfg.SummaryDebounce != 30*time.Second {
		t.Fatalf("defaults = %+v debounce=%v", cfg.LLM, cfg.SummaryDebounce)
	}

	t.Setenv("TEAMUP_LLM_PROVIDER", "anthropic")
	if _, err := Load(); err == nil || !strings.Contains(err.Error(), "TEAMUP_LLM_API_KEY") {
		t.Fatalf("anthropic without key: err = %v", err)
	}

	t.Setenv("TEAMUP_LLM_API_KEY", "test-key")
	t.Setenv("TEAMUP_LLM_SEND_CODE", "true")
	t.Setenv("TEAMUP_SUMMARY_DEBOUNCE", "5s")
	cfg, err = Load()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.LLM.APIKey != "test-key" || !cfg.LLM.SendCode || cfg.SummaryDebounce != 5*time.Second {
		t.Fatalf("configured = %+v debounce=%v", cfg.LLM, cfg.SummaryDebounce)
	}
}
