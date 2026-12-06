package auth_test

import (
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
	tm := auth.NewTokenManager("test-secret-key", time.Hour)
	token, err := tm.IssueToken("user-123", "capablanca")
	if err != nil {
		t.Fatalf("unexpected error issuing token: %v", err)
	}

	claims, err := tm.ParseToken(token)
	if err != nil {
		t.Fatalf("unexpected error parsing token: %v", err)
	}
	if claims.UserID != "user-123" || claims.Username != "capablanca" {
		t.Fatalf("unexpected claims: %+v", claims)
	}

	other := auth.NewTokenManager("wrong-secret", time.Hour)
	if _, err := other.ParseToken(token); err == nil {
		t.Fatal("expected signature error with different secret")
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
