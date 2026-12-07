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
		"REFRESH_TTL",
		"CORS_ORIGINS",
		"TRUST_PROXY",
		"TRUSTED_PROXY_HOPS",
		"COOKIE_SECURE",
		"COOKIE_SAME_SITE",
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
	if cfg.JWTTTL != 15*time.Minute {
		t.Fatalf("expected 15m default JWTTTL, got %v", cfg.JWTTTL)
	}
	if cfg.RefreshTTL != 30*24*time.Hour {
		t.Fatalf("expected 30d default RefreshTTL, got %v", cfg.RefreshTTL)
	}
	if cfg.TrustProxy {
		t.Fatal("expected TrustProxy=false by default")
	}
	if cfg.TrustedProxyHops != 1 {
		t.Fatalf("expected TrustedProxyHops=1 by default, got %d", cfg.TrustedProxyHops)
	}
	if cfg.CookieSecure {
		t.Fatal("expected CookieSecure=false in development by default")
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
	t.Setenv("JWT_TTL", "10m")
	t.Setenv("REFRESH_TTL", "168h")
	t.Setenv("TRUST_PROXY", "true")
	t.Setenv("TRUSTED_PROXY_HOPS", "2")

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
	if cfg.JWTTTL != 10*time.Minute {
		t.Fatalf("expected JWTTTL=10m, got %v", cfg.JWTTTL)
	}
	if cfg.RefreshTTL != 168*time.Hour {
		t.Fatalf("expected RefreshTTL=168h, got %v", cfg.RefreshTTL)
	}
	if !cfg.TrustProxy {
		t.Fatal("expected TrustProxy=true")
	}
	if cfg.TrustedProxyHops != 2 {
		t.Fatalf("expected TrustedProxyHops=2, got %d", cfg.TrustedProxyHops)
	}
	if !cfg.CookieSecure {
		t.Fatal("expected CookieSecure=true by default in production")
	}
}

func TestFromEnv_RejectsInvalidOptionsAndWildcardCORS(t *testing.T) {
	cases := []struct {
		name  string
		key   string
		value string
	}{
		{name: "invalid JWT_TTL", key: "JWT_TTL", value: "not-a-duration"},
		{name: "negative JWT_TTL", key: "JWT_TTL", value: "-1h"},
		{name: "invalid REFRESH_TTL", key: "REFRESH_TTL", value: "0s"},
		{name: "zero TRUSTED_PROXY_HOPS", key: "TRUSTED_PROXY_HOPS", value: "0"},
		{name: "negative TRUSTED_PROXY_HOPS", key: "TRUSTED_PROXY_HOPS", value: "-2"},
		{name: "non-int TRUSTED_PROXY_HOPS", key: "TRUSTED_PROXY_HOPS", value: "two"},
		{name: "invalid COOKIE_SECURE", key: "COOKIE_SECURE", value: "maybe"},
		{name: "invalid COOKIE_SAME_SITE", key: "COOKIE_SAME_SITE", value: "invalid"},
		{name: "wildcard CORS_ORIGINS", key: "CORS_ORIGINS", value: "*"},
		{name: "wildcard in CORS_ORIGINS list", key: "CORS_ORIGINS", value: "http://localhost:5173, *"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			clearConfigEnv(t)
			t.Setenv(tc.key, tc.value)
			if _, err := config.FromEnv(); err == nil {
				t.Fatalf("expected error for %s=%q, got nil", tc.key, tc.value)
			}
		})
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
