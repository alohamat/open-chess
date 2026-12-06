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
	return payload.Token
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
		matches[i] = map[string]any{
			"id":            fmt.Sprintf("m-%d", i),
			"playedAt":      "2026-12-06T12:00:00.000Z",
			"mode":          "bot",
			"opponentLabel": "Stockfish",
			"playerColor":   "w",
			"whiteName":     "BatchTester",
			"blackName":     "Stockfish",
			"result":        "1-0",
			"resultReason":  "Xeque-mate",
			"timeControl":   "5+0",
			"movesCount":    10,
			"pgn":           "1. e4 e5 1-0",
		}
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
	getUserByIDFn       func(ctx context.Context, userID string) (model.User, error)
	getUserByUsernameFn func(ctx context.Context, username string) (model.User, error)
	listMatchesFn       func(ctx context.Context, userID string, limit int) ([]model.Match, model.PlayerStats, error)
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

func (f *faultyStore) ListMatches(ctx context.Context, userID string, limit int) ([]model.Match, model.PlayerStats, error) {
	if f.listMatchesFn != nil {
		return f.listMatchesFn(ctx, userID, limit)
	}
	return f.Store.ListMatches(ctx, userID, limit)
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
		listMatchesFn: func(_ context.Context, _ string, _ int) ([]model.Match, model.PlayerStats, error) {
			return nil, model.PlayerStats{}, dbErr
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
