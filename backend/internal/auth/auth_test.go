package auth_test

import (
	"encoding/base64"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/alohamat/open-chess/backend/internal/auth"
	"golang.org/x/crypto/bcrypt"
)

func TestPasswordHashAndVerify(t *testing.T) {
	hash, err := auth.HashPassword("segredo123")
	if err != nil {
		t.Fatalf("unexpected error hashing password: %v", err)
	}
	if hash == "segredo123" || hash == "" {
		t.Fatalf("expected non-empty bcrypt hash, got %q", hash)
	}
	if err := auth.CheckPassword(hash, "segredo123"); err != nil {
		t.Fatalf("expected valid password check, got %v", err)
	}
	if err := auth.CheckPassword(hash, "errada"); err == nil {
		t.Fatal("expected error for wrong password, got nil")
	}
}

func TestTokenManager_IssueAndParse(t *testing.T) {
	tm := auth.NewTokenManager("test-secret-key", 0)
	token, err := tm.IssueToken("user-123", "capablanca")
	if err != nil {
		t.Fatalf("unexpected error issuing token: %v", err)
	}

	claims, err := tm.ParseToken(token)
	if err != nil {
		t.Fatalf("unexpected error parsing token: %v", err)
	}
	if claims.Subject != "user-123" || claims.UserID() != "user-123" || claims.Username != "capablanca" {
		t.Fatalf("unexpected claims: %+v", claims)
	}
	if claims.ExpiresAt == nil || claims.IssuedAt == nil {
		t.Fatalf("expected exp and iat claims, got %+v", claims)
	}
	if ttl := claims.ExpiresAt.Time.Sub(claims.IssuedAt.Time); ttl != auth.DefaultAccessTokenTTL {
		t.Fatalf("expected default access TTL %v, got %v", auth.DefaultAccessTokenTTL, ttl)
	}

	// Verify serialized payload has clean single "sub" claim without shadowing
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		t.Fatalf("expected 3 JWT segments, got %d", len(parts))
	}
	rawPayload, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		t.Fatalf("decode JWT payload: %v", err)
	}
	var payloadMap map[string]any
	if err := json.Unmarshal(rawPayload, &payloadMap); err != nil {
		t.Fatalf("unmarshal JWT payload: %v", err)
	}
	if payloadMap["sub"] != "user-123" {
		t.Fatalf("expected sub=user-123 in raw payload, got %v", payloadMap["sub"])
	}

	other := auth.NewTokenManager("wrong-secret", time.Hour)
	if _, err := other.ParseToken(token); err == nil {
		t.Fatal("expected signature error with different secret")
	}
}

func TestOpaqueTokenGenerationAndHashing(t *testing.T) {
	t1, err := auth.GenerateOpaqueToken()
	if err != nil {
		t.Fatalf("generate opaque token 1: %v", err)
	}
	t2, err := auth.GenerateOpaqueToken()
	if err != nil {
		t.Fatalf("generate opaque token 2: %v", err)
	}
	if len(t1) < 32 || t1 == t2 {
		t.Fatalf("expected high-entropy unique opaque tokens, got %q and %q", t1, t2)
	}
	h1 := auth.HashToken(t1)
	if len(h1) != 64 || h1 != auth.HashToken(t1) || h1 == auth.HashToken(t2) {
		t.Fatalf("unexpected SHA-256 token hash: %q", h1)
	}
}

func TestCheckDummyPassword_UsesDefaultBcryptCost(t *testing.T) {
	cost, err := auth.DummyPasswordHashCost()
	if err != nil {
		t.Fatalf("expected valid dummy bcrypt hash, got error: %v", err)
	}
	if cost != bcrypt.DefaultCost {
		t.Fatalf("expected dummy hash cost %d, got %d", bcrypt.DefaultCost, cost)
	}
	if err := auth.CheckDummyPassword("any-password-123"); err == nil {
		t.Fatal("expected dummy password check to fail, got nil")
	}
}
