package config_test

import (
	"testing"
	"time"

	"github.com/alohamat/open-chess/backend/internal/config"
)

func clearConfigEnv(t *testing.T) {
	t.Helper()
	for _, key := range []string{
		"APP_ENV",
		"PORT",
		"STORAGE_DRIVER",
		"MONGO_URI",
		"MONGO_DB",
		"JWT_SECRET",
		"JWT_TTL",
		"CORS_ORIGINS",
		"TRUST_PROXY",
	} {
		t.Setenv(key, "")
	}
}

func TestFromEnv_DevelopmentDefaults(t *testing.T) {
	clearConfigEnv(t)

	cfg, err := config.FromEnv()
	if err != nil {
		t.Fatalf("expected development defaults to succeed, got error: %v", err)
	}
	if cfg.AppEnv != "development" {
		t.Fatalf("expected AppEnv=development, got %q", cfg.AppEnv)
	}
	if cfg.JWTSecret != config.DefaultDevJWTSecret {
		t.Fatalf("expected default dev JWT secret, got %q", cfg.JWTSecret)
	}
	if cfg.JWTTTL != 30*24*time.Hour {
		t.Fatalf("expected 30d default JWTTTL, got %v", cfg.JWTTTL)
	}
	if cfg.TrustProxy {
		t.Fatal("expected TrustProxy=false by default")
	}
}

func TestFromEnv_ProductionRejectsMissingDefaultOrWeakJWTSecret(t *testing.T) {
	cases := []struct {
		name      string
		appEnv    string
		jwtSecret string
	}{
		{
			name:      "production unset secret",
			appEnv:    "production",
			jwtSecret: "",
		},
		{
			name:      "production default dev secret",
			appEnv:    "production",
			jwtSecret: config.DefaultDevJWTSecret,
		},
		{
			name:      "production example placeholder secret",
			appEnv:    "production",
			jwtSecret: "troque-este-segredo-em-producao",
		},
		{
			name:      "production short secret",
			appEnv:    "production",
			jwtSecret: "too-short-secret-12345",
		},
		{
			name:      "staging fails closed without explicit secret",
			appEnv:    "staging",
			jwtSecret: "",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			clearConfigEnv(t)
			t.Setenv("APP_ENV", tc.appEnv)
			t.Setenv("JWT_SECRET", tc.jwtSecret)

			if _, err := config.FromEnv(); err == nil {
				t.Fatalf("expected error for %s, got nil", tc.name)
			}
		})
	}
}

func TestFromEnv_ProductionAcceptsStrongJWTSecret(t *testing.T) {
	clearConfigEnv(t)
	strongSecret := "a-very-strong-random-production-secret-key-2026!"
	t.Setenv("APP_ENV", "production")
	t.Setenv("JWT_SECRET", strongSecret)
	t.Setenv("JWT_TTL", "24h")
	t.Setenv("TRUST_PROXY", "true")

	cfg, err := config.FromEnv()
	if err != nil {
		t.Fatalf("expected valid production config, got error: %v", err)
	}
	if !cfg.IsProduction() {
		t.Fatal("expected IsProduction()=true")
	}
	if cfg.JWTSecret != strongSecret {
		t.Fatalf("expected configured secret, got %q", cfg.JWTSecret)
	}
	if cfg.JWTTTL != 24*time.Hour {
		t.Fatalf("expected JWTTTL=24h, got %v", cfg.JWTTTL)
	}
	if !cfg.TrustProxy {
		t.Fatal("expected TrustProxy=true")
	}
}

func TestFromEnv_RejectsInvalidJWTTTL(t *testing.T) {
	clearConfigEnv(t)
	t.Setenv("JWT_TTL", "not-a-duration")

	if _, err := config.FromEnv(); err == nil {
		t.Fatal("expected error for invalid JWT_TTL, got nil")
	}

	t.Setenv("JWT_TTL", "-1h")
	if _, err := config.FromEnv(); err == nil {
		t.Fatal("expected error for non-positive JWT_TTL, got nil")
	}
}

func TestRedactedMongoURI(t *testing.T) {
	cfg := config.Config{
		MongoURI: "mongodb://admin:supersecret@mongodb:27017/open_chess?authSource=admin",
	}
	got := cfg.RedactedMongoURI()
	if got != "mongodb://admin:xxxxx@mongodb:27017/open_chess?authSource=admin" {
		t.Fatalf("unexpected redacted URI: %q", got)
	}
}
