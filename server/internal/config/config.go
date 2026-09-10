package config

import (
	"os"
	"time"
)

type Config struct {
	Port              string
	DatabaseURL       string
	JWTSecret         string
	GitHubClientID    string
	GitHubSecret      string
	GoogleClientID    string
	GoogleSecret      string
	AllowedOrigins    []string
	AccessTokenTTL    time.Duration
	RefreshTokenTTL   time.Duration
}

func Load() *Config {
	return &Config{
		Port:              getEnv("PORT", "8080"),
		DatabaseURL:       getEnv("DATABASE_URL", ""),
		JWTSecret:         getEnv("TEAMUP_JWT_SECRET", getEnv("JWT_SECRET", "dev-secret-change-in-prod")),
		GitHubClientID:    getEnv("GITHUB_CLIENT_ID", ""),
		GitHubSecret:      getEnv("GITHUB_CLIENT_SECRET", ""),
		GoogleClientID:    getEnv("GOOGLE_CLIENT_ID", ""),
		GoogleSecret:      getEnv("GOOGLE_CLIENT_SECRET", ""),
		AllowedOrigins:    []string{getEnv("ALLOWED_ORIGIN", "http://localhost:3000")},
		AccessTokenTTL:    15 * time.Minute,
		RefreshTokenTTL:   30 * 24 * time.Hour,
	}
}

func getEnv(key, fallback string) string {
	if val := os.Getenv(key); val != "" {
		return val
	}
	return fallback
}
