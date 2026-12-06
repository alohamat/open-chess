package httpapi_test

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/alohamat/open-chess/backend/internal/auth"
	"github.com/alohamat/open-chess/backend/internal/httpapi"
	"github.com/alohamat/open-chess/backend/internal/model"
	"github.com/alohamat/open-chess/backend/internal/store"
)

func doJSON(t *testing.T, client *http.Client, method, url, token string, body any) *http.Response {
	t.Helper()
	var buf bytes.Buffer
	if body != nil {
		if err := json.NewEncoder(&buf).Encode(body); err != nil {
			t.Fatalf("encode json: %v", err)
		}
	}
	req, err := http.NewRequest(method, url, &buf)
	if err != nil {
		t.Fatalf("new request: %v", err)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	resp, err := client.Do(req)
	if err != nil {
		t.Fatalf("do request %s %s: %v", method, url, err)
	}
	return resp
}

func TestHTTPAPI_EndToEndFlow(t *testing.T) {
	mem := store.NewMemoryStore()
	tokens := auth.NewTokenManager("test-secret", time.Hour)
	handler := httpapi.NewHandler(mem, tokens, []string{"http://localhost:5173"})
	srv := httptest.NewServer(handler)
	defer srv.Close()

	client := srv.Client()

	// 1. Health check & CORS preflight
	resp := doJSON(t, client, http.MethodGet, srv.URL+"/api/health", "", nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 health, got %d", resp.StatusCode)
	}
	resp.Body.Close()

	optReq, _ := http.NewRequest(http.MethodOptions, srv.URL+"/api/matches", nil)
	optReq.Header.Set("Origin", "http://localhost:5173")
	optReq.Header.Set("Access-Control-Request-Method", "POST")
	optResp, err := client.Do(optReq)
	if err != nil {
		t.Fatalf("options request: %v", err)
	}
	if optResp.StatusCode != http.StatusNoContent {
		t.Fatalf("expected 204 preflight, got %d", optResp.StatusCode)
	}
	if gotOrigin := optResp.Header.Get("Access-Control-Allow-Origin"); gotOrigin != "http://localhost:5173" {
		t.Fatalf("expected CORS origin header, got %q", gotOrigin)
	}
	optResp.Body.Close()

	// 2. Register + duplicate case-insensitive check + case-insensitive login
	regResp := doJSON(t, client, http.MethodPost, srv.URL+"/api/auth/register", "", map[string]string{
		"username": "TalPlayer",
		"password": "password123",
	})
	if regResp.StatusCode != http.StatusCreated {
		t.Fatalf("expected 201 register, got %d", regResp.StatusCode)
	}
	var authPayload struct {
		Token string     `json:"token"`
		User  model.User `json:"user"`
	}
	if err := json.NewDecoder(regResp.Body).Decode(&authPayload); err != nil {
		t.Fatalf("decode register: %v", err)
	}
	regResp.Body.Close()

	if authPayload.Token == "" || authPayload.User.Username != "TalPlayer" {
		t.Fatalf("unexpected auth payload: %+v", authPayload)
	}

	dupResp := doJSON(t, client, http.MethodPost, srv.URL+"/api/auth/register", "", map[string]string{
		"username": "talplayer",
		"password": "password123",
	})
	if dupResp.StatusCode != http.StatusConflict {
		t.Fatalf("expected 409 duplicate username, got %d", dupResp.StatusCode)
	}
	dupResp.Body.Close()

	loginResp := doJSON(t, client, http.MethodPost, srv.URL+"/api/auth/login", "", map[string]string{
		"username": "TALPLAYER",
		"password": "password123",
	})
	if loginResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 login, got %d", loginResp.StatusCode)
	}
	loginResp.Body.Close()

	token := authPayload.Token

	// 3. Submit match + update accuracy + sync batch preserving accuracy
	postMatchResp := doJSON(t, client, http.MethodPost, srv.URL+"/api/matches", token, map[string]any{
		"id":            "m-1",
		"playedAt":      "2026-12-04T15:00:00.000Z",
		"mode":          "bot",
		"opponentLabel": "Stockfish (1320 Elo)",
		"playerColor":   "w",
		"whiteName":     "TalPlayer",
		"blackName":     "Stockfish",
		"result":        "1-0",
		"resultReason":  "Xeque-mate",
		"timeControl":   "3+2",
		"movesCount":    22,
		"accuracy":      nil,
		"pgn":           "1. e4 e5 1-0",
	})
	if postMatchResp.StatusCode != http.StatusCreated {
		t.Fatalf("expected 201 create match, got %d", postMatchResp.StatusCode)
	}
	postMatchResp.Body.Close()

	wAcc := 91.4
	bAcc := 72.0
	patchResp := doJSON(t, client, http.MethodPatch, srv.URL+"/api/matches/m-1/accuracy", token, map[string]any{
		"white": wAcc,
		"black": bAcc,
	})
	if patchResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 patch accuracy, got %d", patchResp.StatusCode)
	}
	patchResp.Body.Close()

	// Sync batch: sends m-1 again with accuracy=null (must NOT wipe 91.4!), m-2 online loss with accuracy, m-3 local game
	w2 := 88.0
	b2 := 78.6
	syncResp := doJSON(t, client, http.MethodPost, srv.URL+"/api/matches/sync", token, map[string]any{
		"matches": []map[string]any{
			{
				"id":            "m-1",
				"playedAt":      "2026-12-04T15:00:00.000Z",
				"mode":          "bot",
				"opponentLabel": "Stockfish (1320 Elo)",
				"playerColor":   "w",
				"whiteName":     "TalPlayer",
				"blackName":     "Stockfish",
				"result":        "1-0",
				"resultReason":  "Xeque-mate",
				"timeControl":   "3+2",
				"movesCount":    22,
				"accuracy":      nil,
				"pgn":           "1. e4 e5 1-0",
			},
			{
				"id":            "m-2",
				"playedAt":      "2026-12-04T16:00:00.000Z",
				"mode":          "online",
				"opponentLabel": "Sala ABC123",
				"playerColor":   "b",
				"whiteName":     "Rival",
				"blackName":     "TalPlayer",
				"result":        "1-0",
				"resultReason":  "Tempo esgotado",
				"timeControl":   "5+0",
				"movesCount":    30,
				"accuracy":      map[string]any{"white": w2, "black": b2},
				"pgn":           "1. d4 d5 1-0",
			},
			{
				"id":            "m-3",
				"playedAt":      "2026-12-04T17:00:00.000Z",
				"mode":          "local",
				"opponentLabel": "2 jogadores",
				"playerColor":   "w",
				"whiteName":     "Brancas",
				"blackName":     "Pretas",
				"result":        "1/2-1/2",
				"resultReason":  "Empate por acordo",
				"timeControl":   "Sem relógio",
				"movesCount":    15,
				"accuracy":      nil,
				"pgn":           "1. c4 c5 1/2-1/2",
			},
		},
	})
	if syncResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 sync, got %d", syncResp.StatusCode)
	}
	var syncData struct {
		Matches []model.Match     `json:"matches"`
		Stats   model.PlayerStats `json:"stats"`
	}
	if err := json.NewDecoder(syncResp.Body).Decode(&syncData); err != nil {
		t.Fatalf("decode sync: %v", err)
	}
	syncResp.Body.Close()

	if len(syncData.Matches) != 3 {
		t.Fatalf("expected 3 matches sorted desc, got %d", len(syncData.Matches))
	}
	if syncData.Stats.TotalGames != 3 || syncData.Stats.RatedGames != 2 {
		t.Fatalf("unexpected game counts: %+v", syncData.Stats)
	}
	if syncData.Stats.Wins != 1 || syncData.Stats.Losses != 1 || syncData.Stats.WinRate != 50.0 {
		t.Fatalf("unexpected W/L/WinRate: %+v", syncData.Stats)
	}
	// Player accuracies: 91.4 (m-1 preserved!) and 78.6 (m-2 black) => avg 85.0
	if syncData.Stats.AverageAccuracy == nil || *syncData.Stats.AverageAccuracy != 85.0 {
		t.Fatalf("expected AverageAccuracy=85.0, got %+v", syncData.Stats.AverageAccuracy)
	}

	// 4. GET /api/me confirms persisted stats on user profile
	meResp := doJSON(t, client, http.MethodGet, srv.URL+"/api/me", token, nil)
	if meResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 /api/me, got %d", meResp.StatusCode)
	}
	var meData struct {
		User model.User `json:"user"`
	}
	if err := json.NewDecoder(meResp.Body).Decode(&meData); err != nil {
		t.Fatalf("decode /api/me: %v", err)
	}
	meResp.Body.Close()
	if meData.User.Stats.WinRate != 50.0 || meData.User.Stats.AverageAccuracy == nil || *meData.User.Stats.AverageAccuracy != 85.0 {
		t.Fatalf("expected persisted user stats on /api/me, got %+v", meData.User.Stats)
	}

	// 5. Delete m-2 and clear all
	delResp := doJSON(t, client, http.MethodDelete, srv.URL+"/api/matches/m-2", token, nil)
	if delResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 delete match, got %d", delResp.StatusCode)
	}
	var delData struct {
		Stats model.PlayerStats `json:"stats"`
	}
	_ = json.NewDecoder(delResp.Body).Decode(&delData)
	delResp.Body.Close()
	if delData.Stats.RatedGames != 1 || delData.Stats.WinRate != 100.0 {
		t.Fatalf("expected recalculated stats after delete, got %+v", delData.Stats)
	}

	clearResp := doJSON(t, client, http.MethodDelete, srv.URL+"/api/matches", token, nil)
	if clearResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 clear matches, got %d", clearResp.StatusCode)
	}
	clearResp.Body.Close()
}

func TestHTTPAPI_DeletedOrUnknownUserReturns401(t *testing.T) {
	mem := store.NewMemoryStore()
	tokens := auth.NewTokenManager("test-secret", time.Hour)
	handler := httpapi.NewHandler(mem, tokens, []string{"http://localhost:5173"})
	srv := httptest.NewServer(handler)
	defer srv.Close()

	client := srv.Client()
	orphanToken, err := tokens.IssueToken("507f1f77bcf86cd799439011", "GhostUser")
	if err != nil {
		t.Fatalf("issue token: %v", err)
	}

	matchBody := map[string]any{
		"id":            "orphan-m1",
		"playedAt":      "2026-12-04T15:00:00.000Z",
		"mode":          "bot",
		"opponentLabel": "Stockfish",
		"playerColor":   "w",
		"whiteName":     "GhostUser",
		"blackName":     "Stockfish",
		"result":        "1-0",
		"resultReason":  "Xeque-mate",
		"timeControl":   "5+0",
		"movesCount":    10,
		"pgn":           "1. e4 e5 1-0",
	}

	postResp := doJSON(t, client, http.MethodPost, srv.URL+"/api/matches", orphanToken, matchBody)
	if postResp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 on POST /api/matches for missing user, got %d", postResp.StatusCode)
	}
	postResp.Body.Close()

	syncResp := doJSON(t, client, http.MethodPost, srv.URL+"/api/matches/sync", orphanToken, map[string]any{
		"matches": []map[string]any{matchBody},
	})
	if syncResp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 on POST /api/matches/sync for missing user, got %d", syncResp.StatusCode)
	}
	syncResp.Body.Close()

	clearResp := doJSON(t, client, http.MethodDelete, srv.URL+"/api/matches", orphanToken, nil)
	if clearResp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 on DELETE /api/matches for missing user, got %d", clearResp.StatusCode)
	}
	clearResp.Body.Close()
}
