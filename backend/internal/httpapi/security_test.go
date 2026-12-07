package httpapi_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/alohamat/open-chess/backend/internal/auth"
	"github.com/alohamat/open-chess/backend/internal/httpapi"
	"github.com/alohamat/open-chess/backend/internal/model"
	"github.com/alohamat/open-chess/backend/internal/store"
)

func registerUserForTest(t *testing.T, client *http.Client, baseURL, username, password string) string {
	t.Helper()
	token, _ := registerUserWithCookieForTest(t, client, baseURL, username, password)
	return token
}

func registerUserWithCookieForTest(t *testing.T, client *http.Client, baseURL, username, password string) (string, *http.Cookie) {
	t.Helper()
	resp := doJSON(t, client, http.MethodPost, baseURL+"/api/auth/register", "", map[string]string{
		"username": username,
		"password": password,
	})
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("expected 201 register for %s, got %d", username, resp.StatusCode)
	}
	var payload struct {
		Token string `json:"token"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil {
		t.Fatalf("decode register payload: %v", err)
	}
	var refreshCookie *http.Cookie
	for _, c := range resp.Cookies() {
		if c.Name == httpapi.RefreshCookieName {
			refreshCookie = c
			break
		}
	}
	return payload.Token, refreshCookie
}

func sampleMatchBody(id, playedAt string) map[string]any {
	return map[string]any{
		"id":            id,
		"playedAt":      playedAt,
		"mode":          "bot",
		"opponentLabel": "Stockfish",
		"playerColor":   "w",
		"whiteName":     "Tester",
		"blackName":     "Stockfish",
		"result":        "1-0",
		"resultReason":  "Xeque-mate",
		"timeControl":   "5+0",
		"movesCount":    10,
		"pgn":           "1. e4 e5 1-0",
	}
}

func TestHTTPAPI_SyncRejectsOversizedBatch(t *testing.T) {
	mem := store.NewMemoryStore()
	tokens := auth.NewTokenManager("test-secret", time.Hour)
	srv := httptest.NewServer(httpapi.NewHandler(mem, tokens, []string{"http://localhost:5173"}))
	defer srv.Close()

	client := srv.Client()
	token := registerUserForTest(t, client, srv.URL, "BatchTester", "password123")

	matches := make([]map[string]any, httpapi.MaxSyncBatchSize+1)
	for i := range matches {
		matches[i] = sampleMatchBody(fmt.Sprintf("m-%d", i), "2026-12-06T12:00:00.000Z")
	}

	resp := doJSON(t, client, http.MethodPost, srv.URL+"/api/matches/sync", token, map[string]any{
		"matches": matches,
	})
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 for batch size %d, got %d", len(matches), resp.StatusCode)
	}
}

func TestHTTPAPI_DecodeJSONRejectsTrailingPayloadsAndOversizedBodies(t *testing.T) {
	mem := store.NewMemoryStore()
	tokens := auth.NewTokenManager("test-secret", time.Hour)
	srv := httptest.NewServer(httpapi.NewHandler(mem, tokens, []string{"http://localhost:5173"}))
	defer srv.Close()

	client := srv.Client()

	cases := []struct {
		name string
		body string
	}{
		{
			name: "trailing JSON object",
			body: `{"username":"TrailUser","password":"password123"}{"extra":true}`,
		},
		{
			name: "trailing garbage text",
			body: `{"username":"TrailUser2","password":"password123"} garbage`,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req, err := http.NewRequest(http.MethodPost, srv.URL+"/api/auth/register", strings.NewReader(tc.body))
			if err != nil {
				t.Fatalf("new request: %v", err)
			}
			req.Header.Set("Content-Type", "application/json")
			resp, err := client.Do(req)
			if err != nil {
				t.Fatalf("do request: %v", err)
			}
			defer resp.Body.Close()
			if resp.StatusCode != http.StatusBadRequest {
				t.Fatalf("expected 400 for %s, got %d", tc.name, resp.StatusCode)
			}
		})
	}

	t.Run("oversized body returns 413", func(t *testing.T) {
		hugePayload := `{"username":"BigBodyUser","password":"` + strings.Repeat("a", (2<<20)+1024) + `"}`
		req, err := http.NewRequest(http.MethodPost, srv.URL+"/api/auth/register", strings.NewReader(hugePayload))
		if err != nil {
			t.Fatalf("new request: %v", err)
		}
		req.Header.Set("Content-Type", "application/json")
		resp, err := client.Do(req)
		if err != nil {
			t.Fatalf("do request: %v", err)
		}
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusRequestEntityTooLarge {
			t.Fatalf("expected 413 for oversized body, got %d", resp.StatusCode)
		}
	})
}

func TestHTTPAPI_AuthRateLimiting_IPAndAccount(t *testing.T) {
	var mu sync.Mutex
	currentTime := time.Date(2026, 12, 6, 12, 0, 0, 0, time.UTC)
	nowFn := func() time.Time {
		mu.Lock()
		defer mu.Unlock()
		return currentTime
	}
	advanceTime := func(d time.Duration) {
		mu.Lock()
		currentTime = currentTime.Add(d)
		mu.Unlock()
	}

	t.Run("register IP limit ignores spoofed X-Forwarded-For when TrustProxy is false", func(t *testing.T) {
		mem := store.NewMemoryStore()
		tokens := auth.NewTokenManager("test-secret", time.Hour)
		handler := httpapi.NewHandlerWithOptions(mem, tokens, httpapi.Options{
			CORSOrigins: []string{"http://localhost:5173"},
			TrustProxy:  false,
			AuthRateLimit: &httpapi.RateLimitConfig{
				LoginIPMax:      5,
				LoginAccountMax: 5,
				RegisterIPMax:   2,
				Window:          time.Minute,
			},
			Now: nowFn,
		})
		srv := httptest.NewServer(handler)
		defer srv.Close()

		for i := range 3 {
			body, _ := json.Marshal(map[string]string{
				"username": fmt.Sprintf("RegUser%d", i),
				"password": "password123",
			})
			req, _ := http.NewRequest(http.MethodPost, srv.URL+"/api/auth/register", bytes.NewReader(body))
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("X-Forwarded-For", fmt.Sprintf("203.0.113.%d", i+1))
			resp, err := srv.Client().Do(req)
			if err != nil {
				t.Fatalf("register request %d: %v", i, err)
			}
			resp.Body.Close()

			if i < 2 && resp.StatusCode != http.StatusCreated {
				t.Fatalf("attempt %d: expected 201, got %d", i, resp.StatusCode)
			}
			if i == 2 {
				if resp.StatusCode != http.StatusTooManyRequests {
					t.Fatalf("attempt %d: expected 429, got %d", i, resp.StatusCode)
				}
				if resp.Header.Get("Retry-After") == "" {
					t.Fatal("expected Retry-After header on 429 response")
				}
			}
		}

		// Advancing clock past window resets the bucket
		advanceTime(61 * time.Second)
		resp := doJSON(t, srv.Client(), http.MethodPost, srv.URL+"/api/auth/register", "", map[string]string{
			"username": "RegUserAfterWindow",
			"password": "password123",
		})
		resp.Body.Close()
		if resp.StatusCode != http.StatusCreated {
			t.Fatalf("expected 201 after rate-limit window elapsed, got %d", resp.StatusCode)
		}
	})

	t.Run("forged leftmost X-Forwarded-For cannot bypass IP rate limit when TrustProxy is true", func(t *testing.T) {
		mem := store.NewMemoryStore()
		tokens := auth.NewTokenManager("test-secret", time.Hour)
		handler := httpapi.NewHandlerWithOptions(mem, tokens, httpapi.Options{
			CORSOrigins:      []string{"http://localhost:5173"},
			TrustProxy:       true,
			TrustedProxyHops: 1,
			AuthRateLimit: &httpapi.RateLimitConfig{
				LoginIPMax:      2,
				LoginAccountMax: 20,
				RegisterIPMax:   10,
				Window:          time.Minute,
			},
			Now: nowFn,
		})
		srv := httptest.NewServer(handler)
		defer srv.Close()

		// Attacker rotates leftmost forged IP on every attempt while proxy appends real IP 203.0.113.77
		for i := range 3 {
			body, _ := json.Marshal(map[string]string{
				"username": fmt.Sprintf("VictimUser%d", i),
				"password": "wrong-password",
			})
			req, _ := http.NewRequest(http.MethodPost, srv.URL+"/api/auth/login", bytes.NewReader(body))
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("X-Forwarded-For", fmt.Sprintf("198.51.100.%d, 203.0.113.77", i+1))
			resp, err := srv.Client().Do(req)
			if err != nil {
				t.Fatalf("login attempt %d: %v", i, err)
			}
			resp.Body.Close()

			if i < 2 && resp.StatusCode != http.StatusUnauthorized {
				t.Fatalf("attempt %d: expected 401, got %d", i, resp.StatusCode)
			}
			if i == 2 && resp.StatusCode != http.StatusTooManyRequests {
				t.Fatalf("attempt %d: expected 429 (spoofed leftmost XFF must not bypass limit), got %d", i, resp.StatusCode)
			}
		}
	})

	t.Run("TrustedProxyHops=2 extracts rightmost untrusted client IP behind two proxies", func(t *testing.T) {
		mem := store.NewMemoryStore()
		tokens := auth.NewTokenManager("test-secret", time.Hour)
		handler := httpapi.NewHandlerWithOptions(mem, tokens, httpapi.Options{
			CORSOrigins:      []string{"http://localhost:5173"},
			TrustProxy:       true,
			TrustedProxyHops: 2,
			AuthRateLimit: &httpapi.RateLimitConfig{
				LoginIPMax:      2,
				LoginAccountMax: 20,
				RegisterIPMax:   10,
				Window:          time.Minute,
			},
			Now: nowFn,
		})
		srv := httptest.NewServer(handler)
		defer srv.Close()

		// Chain: <spoofed>, <real client 203.0.113.88>, <inner proxy 10.0.0.5>
		for i := range 3 {
			body, _ := json.Marshal(map[string]string{
				"username": fmt.Sprintf("TwoHopUser%d", i),
				"password": "wrong-password",
			})
			req, _ := http.NewRequest(http.MethodPost, srv.URL+"/api/auth/login", bytes.NewReader(body))
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("X-Forwarded-For", fmt.Sprintf("192.0.2.%d, 203.0.113.88, 10.0.0.5", i+1))
			resp, err := srv.Client().Do(req)
			if err != nil {
				t.Fatalf("login attempt %d: %v", i, err)
			}
			resp.Body.Close()

			if i < 2 && resp.StatusCode != http.StatusUnauthorized {
				t.Fatalf("attempt %d: expected 401, got %d", i, resp.StatusCode)
			}
			if i == 2 && resp.StatusCode != http.StatusTooManyRequests {
				t.Fatalf("attempt %d: expected 429 for same client behind 2 hops, got %d", i, resp.StatusCode)
			}
		}

		// A different real client behind the same inner proxy 10.0.0.5 must NOT be blocked
		body, _ := json.Marshal(map[string]string{
			"username": "OtherClientUser",
			"password": "wrong-password",
		})
		req, _ := http.NewRequest(http.MethodPost, srv.URL+"/api/auth/login", bytes.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-Forwarded-For", "192.0.2.99, 203.0.113.99, 10.0.0.5")
		resp, err := srv.Client().Do(req)
		if err != nil {
			t.Fatalf("other client login: %v", err)
		}
		resp.Body.Close()
		if resp.StatusCode != http.StatusUnauthorized {
			t.Fatalf("expected 401 (not 429) for distinct client IP behind same proxy, got %d", resp.StatusCode)
		}
	})

	t.Run("login account limit blocks distributed attempts across distinct IPs", func(t *testing.T) {
		mem := store.NewMemoryStore()
		tokens := auth.NewTokenManager("test-secret", time.Hour)
		handler := httpapi.NewHandlerWithOptions(mem, tokens, httpapi.Options{
			CORSOrigins: []string{"http://localhost:5173"},
			TrustProxy:  true,
			AuthRateLimit: &httpapi.RateLimitConfig{
				LoginIPMax:      10,
				LoginAccountMax: 2,
				RegisterIPMax:   10,
				Window:          time.Minute,
			},
			Now: nowFn,
		})
		srv := httptest.NewServer(handler)
		defer srv.Close()

		registerUserForTest(t, srv.Client(), srv.URL, "TargetPlayer", "correctpass")

		usernames := []string{"TargetPlayer", "targetplayer", "TARGETPLAYER"}
		for i, uname := range usernames {
			body, _ := json.Marshal(map[string]string{
				"username": uname,
				"password": "wrong-password",
			})
			req, _ := http.NewRequest(http.MethodPost, srv.URL+"/api/auth/login", bytes.NewReader(body))
			req.Header.Set("Content-Type", "application/json")
			req.Header.Set("X-Forwarded-For", fmt.Sprintf("198.51.100.%d", i+1))
			resp, err := srv.Client().Do(req)
			if err != nil {
				t.Fatalf("login attempt %d: %v", i, err)
			}
			resp.Body.Close()

			if i < 2 && resp.StatusCode != http.StatusUnauthorized {
				t.Fatalf("attempt %d: expected 401, got %d", i, resp.StatusCode)
			}
			if i == 2 && resp.StatusCode != http.StatusTooManyRequests {
				t.Fatalf("attempt %d: expected 429 for account rate limit, got %d", i, resp.StatusCode)
			}
		}
	})

	t.Run("login IP limit blocks brute force across different usernames", func(t *testing.T) {
		mem := store.NewMemoryStore()
		tokens := auth.NewTokenManager("test-secret", time.Hour)
		handler := httpapi.NewHandlerWithOptions(mem, tokens, httpapi.Options{
			CORSOrigins: []string{"http://localhost:5173"},
			TrustProxy:  false,
			AuthRateLimit: &httpapi.RateLimitConfig{
				LoginIPMax:      2,
				LoginAccountMax: 10,
				RegisterIPMax:   10,
				Window:          time.Minute,
			},
			Now: nowFn,
		})
		srv := httptest.NewServer(handler)
		defer srv.Close()

		for i := range 3 {
			resp := doJSON(t, srv.Client(), http.MethodPost, srv.URL+"/api/auth/login", "", map[string]string{
				"username": fmt.Sprintf("RandomUser%d", i),
				"password": "wrong-password",
			})
			resp.Body.Close()

			if i < 2 && resp.StatusCode != http.StatusUnauthorized {
				t.Fatalf("attempt %d: expected 401, got %d", i, resp.StatusCode)
			}
			if i == 2 && resp.StatusCode != http.StatusTooManyRequests {
				t.Fatalf("attempt %d: expected 429 for login IP limit, got %d", i, resp.StatusCode)
			}
		}
	})
}

func TestHTTPAPI_AuthenticatedUserWriteRateLimiting(t *testing.T) {
	currentTime := time.Date(2026, 12, 6, 12, 0, 0, 0, time.UTC)
	mem := store.NewMemoryStore()
	tokens := auth.NewTokenManager("test-secret", time.Hour)
	handler := httpapi.NewHandlerWithOptions(mem, tokens, httpapi.Options{
		CORSOrigins: []string{"http://localhost:5173"},
		AuthRateLimit: &httpapi.RateLimitConfig{
			LoginIPMax:      20,
			LoginAccountMax: 20,
			RegisterIPMax:   20,
			RefreshIPMax:    20,
			WriteUserMax:    3,
			Window:          time.Minute,
		},
		Now: func() time.Time { return currentTime },
	})
	srv := httptest.NewServer(handler)
	defer srv.Close()

	tokenA := registerUserForTest(t, srv.Client(), srv.URL, "SpamUserA", "password123")
	tokenB := registerUserForTest(t, srv.Client(), srv.URL, "NormalUserB", "password123")

	// User A performs 3 writes (POST, PATCH, DELETE) -> all succeed
	r1 := doJSON(t, srv.Client(), http.MethodPost, srv.URL+"/api/matches", tokenA, sampleMatchBody("w-1", "2026-12-06T12:00:00Z"))
	r1.Body.Close()
	if r1.StatusCode != http.StatusCreated {
		t.Fatalf("write 1: expected 201, got %d", r1.StatusCode)
	}

	r2 := doJSON(t, srv.Client(), http.MethodPatch, srv.URL+"/api/matches/w-1/accuracy", tokenA, map[string]any{"white": 85.0})
	r2.Body.Close()
	if r2.StatusCode != http.StatusOK {
		t.Fatalf("write 2: expected 200, got %d", r2.StatusCode)
	}

	r3 := doJSON(t, srv.Client(), http.MethodPost, srv.URL+"/api/matches/sync", tokenA, map[string]any{"matches": []any{}})
	r3.Body.Close()
	if r3.StatusCode != http.StatusOK {
		t.Fatalf("write 3: expected 200, got %d", r3.StatusCode)
	}

	// 4th write for User A (DELETE /api/matches) -> 429 Too Many Requests with Retry-After
	r4 := doJSON(t, srv.Client(), http.MethodDelete, srv.URL+"/api/matches", tokenA, nil)
	r4.Body.Close()
	if r4.StatusCode != http.StatusTooManyRequests {
		t.Fatalf("write 4: expected 429, got %d", r4.StatusCode)
	}
	if r4.Header.Get("Retry-After") == "" {
		t.Fatal("expected Retry-After header on per-user write rate limit")
	}

	// Read endpoint for User A is still allowed
	rGet := doJSON(t, srv.Client(), http.MethodGet, srv.URL+"/api/matches", tokenA, nil)
	rGet.Body.Close()
	if rGet.StatusCode != http.StatusOK {
		t.Fatalf("GET /api/matches while write-limited: expected 200, got %d", rGet.StatusCode)
	}

	// User B has an independent per-user write bucket
	rB := doJSON(t, srv.Client(), http.MethodPost, srv.URL+"/api/matches", tokenB, sampleMatchBody("b-1", "2026-12-06T12:00:00Z"))
	rB.Body.Close()
	if rB.StatusCode != http.StatusCreated {
		t.Fatalf("User B write: expected 201, got %d", rB.StatusCode)
	}
}

func TestHTTPAPI_RefreshCookieRotationReplayDetectionLogoutAndCSRF(t *testing.T) {
	var mu sync.Mutex
	currentTime := time.Date(2026, 12, 6, 12, 0, 0, 0, time.UTC)
	nowFn := func() time.Time {
		mu.Lock()
		defer mu.Unlock()
		return currentTime
	}

	mem := store.NewMemoryStore()
	tokens := auth.NewTokenManager("test-secret", 15*time.Minute)
	handler := httpapi.NewHandlerWithOptions(mem, tokens, httpapi.Options{
		CORSOrigins:  []string{"http://localhost:5173", "*"},
		CookieSecure: true,
		RefreshTTL:   24 * time.Hour,
		Now:          nowFn,
	})
	srv := httptest.NewServer(handler)
	defer srv.Close()

	// CORS credentials enabled for allowed origin, wildcard rejected
	optReq, _ := http.NewRequest(http.MethodOptions, srv.URL+"/api/auth/refresh", nil)
	optReq.Header.Set("Origin", "http://localhost:5173")
	optResp, err := srv.Client().Do(optReq)
	if err != nil {
		t.Fatalf("options request: %v", err)
	}
	optResp.Body.Close()
	if optResp.Header.Get("Access-Control-Allow-Origin") != "http://localhost:5173" {
		t.Fatalf("expected specific origin, got %q", optResp.Header.Get("Access-Control-Allow-Origin"))
	}
	if optResp.Header.Get("Access-Control-Allow-Credentials") != "true" {
		t.Fatalf("expected Access-Control-Allow-Credentials=true, got %q", optResp.Header.Get("Access-Control-Allow-Credentials"))
	}

	evilOptReq, _ := http.NewRequest(http.MethodOptions, srv.URL+"/api/auth/refresh", nil)
	evilOptReq.Header.Set("Origin", "https://evil.example")
	evilOptResp, err := srv.Client().Do(evilOptReq)
	if err != nil {
		t.Fatalf("evil options request: %v", err)
	}
	evilOptResp.Body.Close()
	if got := evilOptResp.Header.Get("Access-Control-Allow-Origin"); got != "" {
		t.Fatalf("expected empty ACAO for disallowed origin (wildcard must be rejected), got %q", got)
	}

	// Register issues HttpOnly; Secure; SameSite=Lax refresh cookie
	_, cookie1 := registerUserWithCookieForTest(t, srv.Client(), srv.URL, "CookieUser", "password123")
	if cookie1 == nil || cookie1.Value == "" {
		t.Fatal("expected refresh cookie on register")
	}
	if !cookie1.HttpOnly || !cookie1.Secure || cookie1.SameSite != http.SameSiteLaxMode || cookie1.Path != httpapi.RefreshCookiePath {
		t.Fatalf("unexpected refresh cookie attributes: %+v", cookie1)
	}

	doRefresh := func(c *http.Cookie, origin string) *http.Response {
		req, _ := http.NewRequest(http.MethodPost, srv.URL+"/api/auth/refresh", nil)
		if origin != "" {
			req.Header.Set("Origin", origin)
		}
		if c != nil {
			req.AddCookie(c)
		}
		resp, err := srv.Client().Do(req)
		if err != nil {
			t.Fatalf("refresh request: %v", err)
		}
		return resp
	}

	// CSRF protection rejects missing Origin, null Origin, and untrusted Origin
	for _, badOrigin := range []string{"", "null", "https://evil.example"} {
		resp := doRefresh(cookie1, badOrigin)
		resp.Body.Close()
		if resp.StatusCode != http.StatusForbidden {
			t.Fatalf("origin %q: expected 403 CSRF rejection, got %d", badOrigin, resp.StatusCode)
		}
	}

	// Valid Origin rotates refresh cookie -> cookie2
	refreshResp := doRefresh(cookie1, "http://localhost:5173")
	if refreshResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 refresh, got %d", refreshResp.StatusCode)
	}
	var refreshedPayload struct {
		Token string     `json:"token"`
		User  model.User `json:"user"`
	}
	if err := json.NewDecoder(refreshResp.Body).Decode(&refreshedPayload); err != nil {
		t.Fatalf("decode refresh payload: %v", err)
	}
	var cookie2 *http.Cookie
	for _, c := range refreshResp.Cookies() {
		if c.Name == httpapi.RefreshCookieName {
			cookie2 = c
		}
	}
	refreshResp.Body.Close()
	if refreshedPayload.Token == "" || refreshedPayload.User.Username != "CookieUser" {
		t.Fatalf("unexpected refresh payload: %+v", refreshedPayload)
	}
	if cookie2 == nil || cookie2.Value == "" || cookie2.Value == cookie1.Value {
		t.Fatalf("expected rotated refresh cookie distinct from cookie1, got %+v", cookie2)
	}

	// Replaying old cookie1 must fail (401) AND revoke entire token family (invalidating cookie2 too!)
	replayResp := doRefresh(cookie1, "http://localhost:5173")
	replayResp.Body.Close()
	if replayResp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 on replayed refresh cookie, got %d", replayResp.StatusCode)
	}

	familyRevokedResp := doRefresh(cookie2, "http://localhost:5173")
	familyRevokedResp.Body.Close()
	if familyRevokedResp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 on sibling cookie2 after family revocation, got %d", familyRevokedResp.StatusCode)
	}

	// Login again -> get cookie3 -> logout revokes cookie3 server-side and clears cookie
	loginResp := doJSON(t, srv.Client(), http.MethodPost, srv.URL+"/api/auth/login", "", map[string]string{
		"username": "CookieUser",
		"password": "password123",
	})
	var cookie3 *http.Cookie
	for _, c := range loginResp.Cookies() {
		if c.Name == httpapi.RefreshCookieName {
			cookie3 = c
		}
	}
	loginResp.Body.Close()
	if cookie3 == nil {
		t.Fatal("expected refresh cookie on login")
	}

	// Logout rejects evil origin
	badLogoutReq, _ := http.NewRequest(http.MethodPost, srv.URL+"/api/auth/logout", nil)
	badLogoutReq.Header.Set("Origin", "https://evil.example")
	badLogoutReq.AddCookie(cookie3)
	badLogoutResp, _ := srv.Client().Do(badLogoutReq)
	badLogoutResp.Body.Close()
	if badLogoutResp.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 on logout with untrusted origin, got %d", badLogoutResp.StatusCode)
	}

	// Logout with allowed origin succeeds, clears cookie, and revokes token server-side
	logoutReq, _ := http.NewRequest(http.MethodPost, srv.URL+"/api/auth/logout", nil)
	logoutReq.Header.Set("Origin", "http://localhost:5173")
	logoutReq.AddCookie(cookie3)
	logoutResp, err := srv.Client().Do(logoutReq)
	if err != nil {
		t.Fatalf("logout request: %v", err)
	}
	var clearedCookie *http.Cookie
	for _, c := range logoutResp.Cookies() {
		if c.Name == httpapi.RefreshCookieName {
			clearedCookie = c
		}
	}
	logoutResp.Body.Close()
	if logoutResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 logout, got %d", logoutResp.StatusCode)
	}
	if clearedCookie == nil || clearedCookie.MaxAge >= 0 {
		t.Fatalf("expected cleared refresh cookie with MaxAge < 0, got %+v", clearedCookie)
	}

	afterLogoutResp := doRefresh(cookie3, "http://localhost:5173")
	afterLogoutResp.Body.Close()
	if afterLogoutResp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 refresh after logout revocation, got %d", afterLogoutResp.StatusCode)
	}
}

func TestHTTPAPI_LoginUnknownUserPerformsBcryptWorkAndMatchesError(t *testing.T) {
	mem := store.NewMemoryStore()
	tokens := auth.NewTokenManager("test-secret", time.Hour)
	srv := httptest.NewServer(httpapi.NewHandler(mem, tokens, []string{"http://localhost:5173"}))
	defer srv.Close()

	registerUserForTest(t, srv.Client(), srv.URL, "RealPlayer", "correctpass")

	knownResp := doJSON(t, srv.Client(), http.MethodPost, srv.URL+"/api/auth/login", "", map[string]string{
		"username": "RealPlayer",
		"password": "wrong-password",
	})
	knownBody, _ := io.ReadAll(knownResp.Body)
	knownResp.Body.Close()

	start := time.Now()
	unknownResp := doJSON(t, srv.Client(), http.MethodPost, srv.URL+"/api/auth/login", "", map[string]string{
		"username": "NonExistentPlayer999",
		"password": "wrong-password",
	})
	unknownElapsed := time.Since(start)
	unknownBody, _ := io.ReadAll(unknownResp.Body)
	unknownResp.Body.Close()

	if knownResp.StatusCode != http.StatusUnauthorized || unknownResp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 for both known (%d) and unknown (%d) login failures", knownResp.StatusCode, unknownResp.StatusCode)
	}
	if string(knownBody) != string(unknownBody) {
		t.Fatalf("expected identical error responses, got known=%q unknown=%q", string(knownBody), string(unknownBody))
	}
	if unknownElapsed < 10*time.Millisecond {
		t.Fatalf("expected unknown-user login to perform dummy bcrypt comparison (>=10ms), took only %v", unknownElapsed)
	}
}

type faultyStore struct {
	store.Store
	pingFn              func(ctx context.Context) error
	getUserByIDFn       func(ctx context.Context, userID string) (model.User, error)
	getUserByUsernameFn func(ctx context.Context, username string) (model.User, error)
	listMatchesFn       func(ctx context.Context, userID string, limit int, before *model.MatchCursor) (store.MatchPage, error)
}

func (f *faultyStore) Ping(ctx context.Context) error {
	if f.pingFn != nil {
		return f.pingFn(ctx)
	}
	return f.Store.Ping(ctx)
}

func (f *faultyStore) GetUserByID(ctx context.Context, userID string) (model.User, error) {
	if f.getUserByIDFn != nil {
		return f.getUserByIDFn(ctx, userID)
	}
	return f.Store.GetUserByID(ctx, userID)
}

func (f *faultyStore) GetUserByUsername(ctx context.Context, username string) (model.User, error) {
	if f.getUserByUsernameFn != nil {
		return f.getUserByUsernameFn(ctx, username)
	}
	return f.Store.GetUserByUsername(ctx, username)
}

func (f *faultyStore) ListMatches(ctx context.Context, userID string, limit int, before *model.MatchCursor) (store.MatchPage, error) {
	if f.listMatchesFn != nil {
		return f.listMatchesFn(ctx, userID, limit, before)
	}
	return f.Store.ListMatches(ctx, userID, limit, before)
}

func assertSecurityHeaders(t *testing.T, resp *http.Response) {
	t.Helper()
	expected := map[string]string{
		"X-Content-Type-Options": "nosniff",
		"X-Frame-Options":        "DENY",
		"Referrer-Policy":        "no-referrer",
	}
	for header, want := range expected {
		if got := resp.Header.Get(header); got != want {
			t.Fatalf("expected header %s=%q, got %q", header, want, got)
		}
	}
}

func TestHTTPAPI_SecurityHeadersPresentOnResponses(t *testing.T) {
	mem := store.NewMemoryStore()
	tokens := auth.NewTokenManager("test-secret", time.Hour)
	srv := httptest.NewServer(httpapi.NewHandler(mem, tokens, []string{"http://localhost:5173"}))
	defer srv.Close()

	healthResp := doJSON(t, srv.Client(), http.MethodGet, srv.URL+"/api/health", "", nil)
	assertSecurityHeaders(t, healthResp)
	healthResp.Body.Close()

	unauthResp := doJSON(t, srv.Client(), http.MethodGet, srv.URL+"/api/me", "", nil)
	assertSecurityHeaders(t, unauthResp)
	unauthResp.Body.Close()

	optReq, _ := http.NewRequest(http.MethodOptions, srv.URL+"/api/matches", nil)
	optReq.Header.Set("Origin", "http://localhost:5173")
	optResp, err := srv.Client().Do(optReq)
	if err != nil {
		t.Fatalf("options request: %v", err)
	}
	assertSecurityHeaders(t, optResp)
	optResp.Body.Close()
}

func TestHTTPAPI_ReadinessProbeAndStructuredAccessLogs(t *testing.T) {
	var logBuf bytes.Buffer
	logger := slog.New(slog.NewJSONHandler(&logBuf, nil))

	var pingErr error
	fs := &faultyStore{
		Store: store.NewMemoryStore(),
		pingFn: func(_ context.Context) error {
			return pingErr
		},
	}
	tokens := auth.NewTokenManager("test-secret", time.Hour)
	handler := httpapi.NewHandlerWithOptions(fs, tokens, httpapi.Options{
		CORSOrigins: []string{"http://localhost:5173"},
		Logger:      logger,
	})
	srv := httptest.NewServer(handler)
	defer srv.Close()

	// Healthy readiness check with secret headers that must NOT appear in logs
	req, _ := http.NewRequest(http.MethodGet, srv.URL+"/api/ready", nil)
	req.Header.Set("Authorization", "Bearer super-secret-jwt-value")
	req.AddCookie(&http.Cookie{Name: httpapi.RefreshCookieName, Value: "super-secret-refresh-cookie"})
	okResp, err := srv.Client().Do(req)
	if err != nil {
		t.Fatalf("ready ok request: %v", err)
	}
	okResp.Body.Close()
	if okResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 /api/ready, got %d", okResp.StatusCode)
	}
	reqID := okResp.Header.Get("X-Request-Id")
	if reqID == "" {
		t.Fatal("expected X-Request-Id response header")
	}

	// Failing DB Ping -> 503 on /api/ready while /api/health stays 200
	pingErr = errors.New("mongodb primary unreachable")
	failResp := doJSON(t, srv.Client(), http.MethodGet, srv.URL+"/api/ready", "", nil)
	failResp.Body.Close()
	if failResp.StatusCode != http.StatusServiceUnavailable {
		t.Fatalf("expected 503 /api/ready when ping fails, got %d", failResp.StatusCode)
	}

	healthResp := doJSON(t, srv.Client(), http.MethodGet, srv.URL+"/api/health", "", nil)
	healthResp.Body.Close()
	if healthResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 /api/health even when DB ping fails, got %d", healthResp.StatusCode)
	}

	logs := logBuf.String()
	if strings.Contains(logs, "super-secret-jwt-value") || strings.Contains(logs, "super-secret-refresh-cookie") {
		t.Fatalf("access logs leaked secrets: %s", logs)
	}
	for _, want := range []string{`"msg":"http request"`, `"requestId":"` + reqID + `"`, `"path":"/api/ready"`, `"status":200`, `"status":503`, `"durationMs":`} {
		if !strings.Contains(logs, want) {
			t.Fatalf("expected %s in structured access logs, got: %s", want, logs)
		}
	}
}

func TestHTTPAPI_PanicRecoveryAndStructuredLogging(t *testing.T) {
	var logBuf bytes.Buffer
	logger := slog.New(slog.NewJSONHandler(&logBuf, nil))

	fs := &faultyStore{
		Store: store.NewMemoryStore(),
		getUserByIDFn: func(_ context.Context, _ string) (model.User, error) {
			panic("simulated db driver panic")
		},
	}
	tokens := auth.NewTokenManager("test-secret", time.Hour)
	token, err := tokens.IssueToken("user-panic-1", "PanicTester")
	if err != nil {
		t.Fatalf("issue token: %v", err)
	}

	handler := httpapi.NewHandlerWithOptions(fs, tokens, httpapi.Options{
		CORSOrigins: []string{"http://localhost:5173"},
		Logger:      logger,
	})
	srv := httptest.NewServer(handler)
	defer srv.Close()

	resp := doJSON(t, srv.Client(), http.MethodGet, srv.URL+"/api/me", token, nil)
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusInternalServerError {
		t.Fatalf("expected 500 after recovered panic, got %d", resp.StatusCode)
	}
	assertSecurityHeaders(t, resp)

	logOutput := logBuf.String()
	if !strings.Contains(logOutput, `"level":"ERROR"`) || !strings.Contains(logOutput, "simulated db driver panic") || !strings.Contains(logOutput, "/api/me") {
		t.Fatalf("expected structured slog error log with panic details, got: %s", logOutput)
	}
}

func TestHTTPAPI_InternalStoreErrorsAreLoggedWithSlog(t *testing.T) {
	var logBuf bytes.Buffer
	logger := slog.New(slog.NewJSONHandler(&logBuf, nil))

	dbErr := errors.New("mongodb connection timeout")
	fs := &faultyStore{
		Store: store.NewMemoryStore(),
		getUserByUsernameFn: func(_ context.Context, _ string) (model.User, error) {
			return model.User{}, dbErr
		},
		listMatchesFn: func(_ context.Context, _ string, _ int, _ *model.MatchCursor) (store.MatchPage, error) {
			return store.MatchPage{}, dbErr
		},
	}
	tokens := auth.NewTokenManager("test-secret", time.Hour)
	token, err := tokens.IssueToken("user-err-1", "ErrorTester")
	if err != nil {
		t.Fatalf("issue token: %v", err)
	}

	handler := httpapi.NewHandlerWithOptions(fs, tokens, httpapi.Options{
		CORSOrigins: []string{"http://localhost:5173"},
		Logger:      logger,
	})
	srv := httptest.NewServer(handler)
	defer srv.Close()

	loginResp := doJSON(t, srv.Client(), http.MethodPost, srv.URL+"/api/auth/login", "", map[string]string{
		"username": "AnyUser",
		"password": "password123",
	})
	loginResp.Body.Close()
	if loginResp.StatusCode != http.StatusInternalServerError {
		t.Fatalf("expected 500 on login store error, got %d", loginResp.StatusCode)
	}

	matchesResp := doJSON(t, srv.Client(), http.MethodGet, srv.URL+"/api/matches", token, nil)
	matchesResp.Body.Close()
	if matchesResp.StatusCode != http.StatusInternalServerError {
		t.Fatalf("expected 500 on listMatches store error, got %d", matchesResp.StatusCode)
	}

	logOutput := logBuf.String()
	if strings.Count(logOutput, "mongodb connection timeout") < 2 {
		t.Fatalf("expected both store errors to be logged via slog, got: %s", logOutput)
	}
	if !strings.Contains(logOutput, `"level":"ERROR"`) {
		t.Fatalf("expected structured JSON ERROR log entries, got: %s", logOutput)
	}
}

func TestHTTPAPI_CrossSiteHTTPSRefreshCookieUsesSameSiteNoneAndSecure(t *testing.T) {
	mem := store.NewMemoryStore()
	tokens := auth.NewTokenManager("test-secret", 15*time.Minute)
	handler := httpapi.NewHandlerWithOptions(mem, tokens, httpapi.Options{
		CORSOrigins: []string{"https://openchess-neon.vercel.app", "http://localhost:5173"},
	})
	srv := httptest.NewServer(handler)
	defer srv.Close()

	body, _ := json.Marshal(map[string]string{
		"username": "CrossSiteUser",
		"password": "password123",
	})
	req, _ := http.NewRequest(http.MethodPost, srv.URL+"/api/auth/register", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Origin", "https://openchess-neon.vercel.app")
	resp, err := srv.Client().Do(req)
	if err != nil {
		t.Fatalf("register request: %v", err)
	}
	var regCookie *http.Cookie
	for _, c := range resp.Cookies() {
		if c.Name == httpapi.RefreshCookieName {
			regCookie = c
		}
	}
	resp.Body.Close()

	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("expected 201 register, got %d", resp.StatusCode)
	}
	if regCookie == nil {
		t.Fatal("expected refresh cookie on cross-site register")
	}
	if regCookie.SameSite != http.SameSiteNoneMode || !regCookie.Secure || !regCookie.HttpOnly {
		t.Fatalf("expected HttpOnly; Secure; SameSite=None for cross-site HTTPS origin, got %+v", regCookie)
	}

	// Logout from cross-site HTTPS origin must clear cookie using matching SameSite=None; Secure
	logoutReq, _ := http.NewRequest(http.MethodPost, srv.URL+"/api/auth/logout", nil)
	logoutReq.Header.Set("Origin", "https://openchess-neon.vercel.app")
	logoutReq.AddCookie(regCookie)
	logoutResp, err := srv.Client().Do(logoutReq)
	if err != nil {
		t.Fatalf("logout request: %v", err)
	}
	var clearedCookie *http.Cookie
	for _, c := range logoutResp.Cookies() {
		if c.Name == httpapi.RefreshCookieName {
			clearedCookie = c
		}
	}
	logoutResp.Body.Close()

	if logoutResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 logout, got %d", logoutResp.StatusCode)
	}
	if clearedCookie == nil || clearedCookie.SameSite != http.SameSiteNoneMode || !clearedCookie.Secure || clearedCookie.MaxAge >= 0 {
		t.Fatalf("expected cleared cookie with SameSite=None; Secure; MaxAge<0, got %+v", clearedCookie)
	}
}
