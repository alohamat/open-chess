package httpapi_test

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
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

func TestHTTPAPI_AccountLifecycle_ChangePasswordAndDeleteAccount(t *testing.T) {
	mem := store.NewMemoryStore()
	tokens := auth.NewTokenManager("test-secret", 15*time.Minute)
	srv := httptest.NewServer(httpapi.NewHandler(mem, tokens, []string{"http://localhost:5173"}))
	defer srv.Close()

	client := srv.Client()
	token, cookie1 := registerUserWithCookieForTest(t, client, srv.URL, "LifecycleUser", "initialPass1")

	// Wrong current password returns 403
	wrongPwResp := doJSON(t, client, http.MethodPatch, srv.URL+"/api/me/password", token, map[string]string{
		"currentPassword": "not-the-password",
		"newPassword":     "updatedPass2",
	})
	wrongPwResp.Body.Close()
	if wrongPwResp.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 for wrong current password, got %d", wrongPwResp.StatusCode)
	}

	// Valid password change updates hash and revokes existing refresh tokens
	changePwResp := doJSON(t, client, http.MethodPatch, srv.URL+"/api/me/password", token, map[string]string{
		"currentPassword": "initialPass1",
		"newPassword":     "updatedPass2",
	})
	changePwResp.Body.Close()
	if changePwResp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 on password change, got %d", changePwResp.StatusCode)
	}

	// Previously issued refresh cookie must now be rejected
	refreshReq, _ := http.NewRequest(http.MethodPost, srv.URL+"/api/auth/refresh", nil)
	refreshReq.Header.Set("Origin", "http://localhost:5173")
	refreshReq.AddCookie(cookie1)
	refreshResp, err := client.Do(refreshReq)
	if err != nil {
		t.Fatalf("refresh after password change: %v", err)
	}
	refreshResp.Body.Close()
	if refreshResp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 refresh after password change revoked tokens, got %d", refreshResp.StatusCode)
	}

	// Old password fails login; new password succeeds
	oldLogin := doJSON(t, client, http.MethodPost, srv.URL+"/api/auth/login", "", map[string]string{
		"username": "LifecycleUser",
		"password": "initialPass1",
	})
	oldLogin.Body.Close()
	if oldLogin.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 login with old password, got %d", oldLogin.StatusCode)
	}

	newLogin := doJSON(t, client, http.MethodPost, srv.URL+"/api/auth/login", "", map[string]string{
		"username": "LifecycleUser",
		"password": "updatedPass2",
	})
	if newLogin.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 login with new password, got %d", newLogin.StatusCode)
	}
	var loginPayload struct {
		Token string `json:"token"`
	}
	_ = json.NewDecoder(newLogin.Body).Decode(&loginPayload)
	var cookie2 *http.Cookie
	for _, c := range newLogin.Cookies() {
		if c.Name == httpapi.RefreshCookieName {
			cookie2 = c
		}
	}
	newLogin.Body.Close()

	// Add a match, then delete account with wrong password (403) and correct password (200)
	addMatch := doJSON(t, client, http.MethodPost, srv.URL+"/api/matches", loginPayload.Token, sampleMatchBody("del-acct-m1", "2026-12-06T12:00:00Z"))
	addMatch.Body.Close()
	if addMatch.StatusCode != http.StatusCreated {
		t.Fatalf("expected 201 match before account delete, got %d", addMatch.StatusCode)
	}

	badDel := doJSON(t, client, http.MethodDelete, srv.URL+"/api/me", loginPayload.Token, map[string]string{
		"password": "wrong-password",
	})
	badDel.Body.Close()
	if badDel.StatusCode != http.StatusForbidden {
		t.Fatalf("expected 403 delete account with wrong password, got %d", badDel.StatusCode)
	}

	delAcct := doJSON(t, client, http.MethodDelete, srv.URL+"/api/me", loginPayload.Token, map[string]string{
		"password": "updatedPass2",
	})
	delAcct.Body.Close()
	if delAcct.StatusCode != http.StatusOK {
		t.Fatalf("expected 200 delete account, got %d", delAcct.StatusCode)
	}

	meAfter := doJSON(t, client, http.MethodGet, srv.URL+"/api/me", loginPayload.Token, nil)
	meAfter.Body.Close()
	if meAfter.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 /api/me after account deletion, got %d", meAfter.StatusCode)
	}

	refreshAfterDelReq, _ := http.NewRequest(http.MethodPost, srv.URL+"/api/auth/refresh", nil)
	refreshAfterDelReq.Header.Set("Origin", "http://localhost:5173")
	refreshAfterDelReq.AddCookie(cookie2)
	refreshAfterDelResp, _ := client.Do(refreshAfterDelReq)
	refreshAfterDelResp.Body.Close()
	if refreshAfterDelResp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 refresh after account deletion, got %d", refreshAfterDelResp.StatusCode)
	}
}

func TestHTTPAPI_MatchHistoryPaginationBeyond100(t *testing.T) {
	mem := store.NewMemoryStore()
	tokens := auth.NewTokenManager("test-secret", time.Hour)
	srv := httptest.NewServer(httpapi.NewHandler(mem, tokens, []string{"http://localhost:5173"}))
	defer srv.Close()

	client := srv.Client()
	token := registerUserForTest(t, client, srv.URL, "ProlificPlayer", "password123")
	user, err := mem.GetUserByUsername(context.Background(), "ProlificPlayer")
	if err != nil {
		t.Fatalf("get user: %v", err)
	}

	// Seed 125 matches directly in store (including intentional timestamp ties!)
	baseTime := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	for i := range 125 {
		// Group every 5 matches onto the same timestamp to verify tie-breaker cursor stability
		playedAt := baseTime.Add(time.Duration(i/5) * time.Minute)
		m := model.Match{
			ID:            fmt.Sprintf("match-%03d", i),
			UserID:        user.ID,
			PlayedAt:      playedAt,
			Mode:          model.ModeBot,
			OpponentLabel: "Stockfish",
			PlayerColor:   "w",
			WhiteName:     "ProlificPlayer",
			BlackName:     "Stockfish",
			Result:        "1-0",
			ResultReason:  "Xeque-mate",
			TimeControl:   "5+0",
			MovesCount:    12,
			PGN:           "1. e4 e5 1-0",
		}
		if _, _, err := mem.UpsertMatch(context.Background(), m); err != nil {
			t.Fatalf("seed match %d: %v", i, err)
		}
	}

	// Page 1 (default limit 100)
	p1Resp := doJSON(t, client, http.MethodGet, srv.URL+"/api/matches", token, nil)
	if p1Resp.StatusCode != http.StatusOK {
		t.Fatalf("page 1: expected 200, got %d", p1Resp.StatusCode)
	}
	var page1 struct {
		Matches    []model.Match     `json:"matches"`
		Stats      model.PlayerStats `json:"stats"`
		NextCursor *string           `json:"nextCursor"`
		HasMore    bool              `json:"hasMore"`
	}
	if err := json.NewDecoder(p1Resp.Body).Decode(&page1); err != nil {
		t.Fatalf("decode page 1: %v", err)
	}
	p1Resp.Body.Close()

	if len(page1.Matches) != 100 || !page1.HasMore || page1.NextCursor == nil || *page1.NextCursor == "" {
		t.Fatalf("unexpected page 1: len=%d hasMore=%v cursor=%v", len(page1.Matches), page1.HasMore, page1.NextCursor)
	}
	if page1.Stats.TotalGames != 125 {
		t.Fatalf("expected TotalGames=125 across full history, got %d", page1.Stats.TotalGames)
	}

	// Page 2 using cursor + explicit limit=50
	p2URL := srv.URL + "/api/matches?limit=50&cursor=" + url.QueryEscape(*page1.NextCursor)
	p2Resp := doJSON(t, client, http.MethodGet, p2URL, token, nil)
	if p2Resp.StatusCode != http.StatusOK {
		t.Fatalf("page 2: expected 200, got %d", p2Resp.StatusCode)
	}
	var page2 struct {
		Matches    []model.Match     `json:"matches"`
		Stats      model.PlayerStats `json:"stats"`
		NextCursor *string           `json:"nextCursor"`
		HasMore    bool              `json:"hasMore"`
	}
	if err := json.NewDecoder(p2Resp.Body).Decode(&page2); err != nil {
		t.Fatalf("decode page 2: %v", err)
	}
	p2Resp.Body.Close()

	if len(page2.Matches) != 25 || page2.HasMore || page2.NextCursor != nil {
		t.Fatalf("unexpected page 2: len=%d hasMore=%v cursor=%v", len(page2.Matches), page2.HasMore, page2.NextCursor)
	}

	seen := make(map[string]bool, 125)
	for _, m := range append(page1.Matches, page2.Matches...) {
		if seen[m.ID] {
			t.Fatalf("duplicate match across pages: %s", m.ID)
		}
		seen[m.ID] = true
	}
	if len(seen) != 125 {
		t.Fatalf("expected 125 unique matches across pages, got %d", len(seen))
	}

	// Validation: invalid limit and invalid cursor return 400
	badLimit := doJSON(t, client, http.MethodGet, srv.URL+"/api/matches?limit=999", token, nil)
	badLimit.Body.Close()
	if badLimit.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 for limit=999, got %d", badLimit.StatusCode)
	}

	badCursor := doJSON(t, client, http.MethodGet, srv.URL+"/api/matches?before=not-a-cursor", token, nil)
	badCursor.Body.Close()
	if badCursor.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 for invalid before cursor, got %d", badCursor.StatusCode)
	}
}
