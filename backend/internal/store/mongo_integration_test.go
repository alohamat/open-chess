package store_test

import (
	"context"
	"errors"
	"fmt"
	"os"
	"sync"
	"testing"
	"time"

	"github.com/alohamat/open-chess/backend/internal/model"
	"github.com/alohamat/open-chess/backend/internal/store"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"
)

func TestMongoStore_Integration(t *testing.T) {
	uri := os.Getenv("TEST_MONGO_URI")
	if uri == "" {
		t.Skip("TEST_MONGO_URI not set; skipping live MongoDB integration test")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	dbName := fmt.Sprintf("open_chess_test_%d", time.Now().UnixNano())
	ms, err := store.NewMongoStore(ctx, uri, dbName)
	if err != nil {
		t.Fatalf("connect mongo store: %v", err)
	}
	defer func() {
		_ = ms.DropDatabase(context.Background())
		_ = ms.Close(context.Background())
	}()

	if err := ms.Ping(ctx); err != nil {
		t.Fatalf("mongo ping failed: %v", err)
	}

	user, err := ms.CreateUser(ctx, "Fischer", "hashed-pw")
	if err != nil {
		t.Fatalf("create user: %v", err)
	}
	if _, err := ms.CreateUser(ctx, "fischer", "hashed-pw-2"); !errors.Is(err, store.ErrUsernameTaken) {
		t.Fatalf("expected ErrUsernameTaken, got %v", err)
	}

	found, err := ms.GetUserByUsername(ctx, "FISCHER")
	if err != nil || found.ID != user.ID {
		t.Fatalf("expected case-insensitive lookup, got %+v, err=%v", found, err)
	}

	m1, err := (model.MatchInput{
		ID:            "mongo-m1",
		PlayedAt:      "2026-12-04T12:00:00Z",
		Mode:          model.ModeBot,
		OpponentLabel: "Stockfish",
		PlayerColor:   "w",
		WhiteName:     "Fischer",
		BlackName:     "Stockfish",
		Result:        "1-0",
		ResultReason:  "Xeque-mate",
		TimeControl:   "10+0",
		MovesCount:    20,
		PGN:           "1. e4 c5 1-0",
	}).ToMatch(user.ID)
	if err != nil {
		t.Fatalf("to match: %v", err)
	}

	_, st, err := ms.UpsertMatch(ctx, m1)
	if err != nil {
		t.Fatalf("upsert match: %v", err)
	}
	if st.Wins != 1 || st.WinRate != 100.0 {
		t.Fatalf("unexpected stats after upsert: %+v", st)
	}

	w := 94.2
	b := 71.8
	_, st, err = ms.UpdateMatchAccuracy(ctx, user.ID, "mongo-m1", model.MatchAccuracy{White: &w, Black: &b})
	if err != nil {
		t.Fatalf("update accuracy: %v", err)
	}
	if st.AverageAccuracy == nil || *st.AverageAccuracy != 94.2 {
		t.Fatalf("expected AverageAccuracy=94.2, got %+v", st)
	}

	// Re-syncing without accuracy must preserve existing accuracy in MongoDB, and
	// batch BulkWrite sync with mixed modes/results must aggregate stats accurately.
	bLossAcc := 60.0
	m2, err := (model.MatchInput{
		ID:            "mongo-m2",
		PlayedAt:      "2026-12-04T13:00:00Z",
		Mode:          model.ModeOnline,
		OpponentLabel: "Sala ABC123",
		PlayerColor:   "b",
		WhiteName:     "Oponente",
		BlackName:     "Fischer",
		Result:        "1-0",
		ResultReason:  "Xeque-mate",
		TimeControl:   "5+0",
		MovesCount:    25,
		Accuracy:      &model.MatchAccuracy{Black: &bLossAcc},
		PGN:           "1. d4 d5 1-0",
	}).ToMatch(user.ID)
	if err != nil {
		t.Fatalf("to match m2: %v", err)
	}
	m3, err := (model.MatchInput{
		ID:            "mongo-m3-local",
		PlayedAt:      "2026-12-04T14:00:00Z",
		Mode:          model.ModeLocal,
		OpponentLabel: "2 jogadores",
		PlayerColor:   "w",
		WhiteName:     "Brancas",
		BlackName:     "Pretas",
		Result:        "1/2-1/2",
		ResultReason:  "Empate por acordo",
		TimeControl:   "Sem relógio",
		MovesCount:    12,
		PGN:           "1. c4 c5 1/2-1/2",
	}).ToMatch(user.ID)
	if err != nil {
		t.Fatalf("to match m3: %v", err)
	}

	syncedPage, err := ms.SyncMatches(ctx, user.ID, []model.Match{m1, m2, m3})
	if err != nil {
		t.Fatalf("sync matches: %v", err)
	}
	if len(syncedPage.Matches) != 3 || syncedPage.HasMore {
		t.Fatalf("expected 3 synced matches with hasMore=false, got len=%d hasMore=%v", len(syncedPage.Matches), syncedPage.HasMore)
	}
	st = syncedPage.Stats
	// TotalGames=3 (local+bot+online), RatedGames=2 (m1 win, m2 loss), WinRate=50.0, AvgAcc=(94.2+60.0)/2=77.1
	if st.TotalGames != 3 || st.RatedGames != 2 || st.Wins != 1 || st.Losses != 1 || st.Draws != 0 || st.WinRate != 50.0 {
		t.Fatalf("unexpected aggregated stats after batch sync: %+v", st)
	}
	if st.ReviewedGames != 2 || st.AverageAccuracy == nil || *st.AverageAccuracy != 77.1 {
		t.Fatalf("expected preserved+aggregated AverageAccuracy=77.1, got %+v", st)
	}

	// Empty sync batch must succeed without BulkWrite error
	if emptyPage, err := ms.SyncMatches(ctx, user.ID, nil); err != nil {
		t.Fatalf("empty sync matches failed: %v", err)
	} else if emptyPage.Stats.TotalGames != 3 {
		t.Fatalf("expected TotalGames=3 on empty sync, got %+v", emptyPage.Stats)
	}

	// Verify user document itself holds persisted stats in MongoDB
	reloadedUser, err := ms.GetUserByID(ctx, user.ID)
	if err != nil {
		t.Fatalf("get user by id: %v", err)
	}
	if reloadedUser.Stats.Wins != 1 || reloadedUser.Stats.Losses != 1 || reloadedUser.Stats.AverageAccuracy == nil || *reloadedUser.Stats.AverageAccuracy != 77.1 {
		t.Fatalf("expected persisted stats in users collection, got %+v", reloadedUser.Stats)
	}

	// Verify refresh token create, rotate, replay family revocation, and user-level revocation
	now := time.Now().UTC()
	rt1 := model.RefreshToken{
		UserID:    user.ID,
		TokenHash: "hash-rt-1",
		FamilyID:  "fam-1",
		ExpiresAt: now.Add(time.Hour),
		CreatedAt: now,
	}
	if err := ms.CreateRefreshToken(ctx, rt1); err != nil {
		t.Fatalf("create refresh token: %v", err)
	}
	rt2, err := ms.RotateRefreshToken(ctx, "hash-rt-1", model.RefreshToken{
		TokenHash: "hash-rt-2",
		ExpiresAt: now.Add(2 * time.Hour),
		CreatedAt: now,
	}, now)
	if err != nil || rt2.UserID != user.ID || rt2.FamilyID != "fam-1" {
		t.Fatalf("rotate refresh token: got %+v, err=%v", rt2, err)
	}
	// Replay of hash-rt-1 must fail and revoke hash-rt-2
	if _, err := ms.RotateRefreshToken(ctx, "hash-rt-1", model.RefreshToken{
		TokenHash: "hash-rt-3",
		ExpiresAt: now.Add(2 * time.Hour),
		CreatedAt: now,
	}, now); !errors.Is(err, store.ErrInvalidRefreshToken) {
		t.Fatalf("expected ErrInvalidRefreshToken on replay, got %v", err)
	}
	if _, err := ms.RotateRefreshToken(ctx, "hash-rt-2", model.RefreshToken{
		TokenHash: "hash-rt-4",
		ExpiresAt: now.Add(2 * time.Hour),
		CreatedAt: now,
	}, now); !errors.Is(err, store.ErrInvalidRefreshToken) {
		t.Fatalf("expected ErrInvalidRefreshToken after family revocation, got %v", err)
	}

	// Verify pagination beyond 100 matches & concurrent same-user writes serialized cleanly
	pagUser, err := ms.CreateUser(ctx, "PaginatedUser", "hashed-pw")
	if err != nil {
		t.Fatalf("create paginated user: %v", err)
	}
	baseTime := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	var batch []model.Match
	for i := range 100 {
		batch = append(batch, model.Match{
			ID:            fmt.Sprintf("pag-%03d", i),
			UserID:        pagUser.ID,
			PlayedAt:      baseTime.Add(time.Duration(i/4) * time.Minute),
			Mode:          model.ModeBot,
			OpponentLabel: "Stockfish",
			PlayerColor:   "w",
			WhiteName:     "PaginatedUser",
			BlackName:     "Stockfish",
			Result:        "1-0",
			ResultReason:  "Xeque-mate",
			TimeControl:   "5+0",
			MovesCount:    10,
			PGN:           "1. e4 e5 1-0",
		})
	}
	if _, err := ms.SyncMatches(ctx, pagUser.ID, batch); err != nil {
		t.Fatalf("sync first 100: %v", err)
	}

	// Concurrently upsert 15 more matches for the same user
	var wg sync.WaitGroup
	errCh := make(chan error, 15)
	for i := 100; i < 115; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			_, _, upErr := ms.UpsertMatch(ctx, model.Match{
				ID:            fmt.Sprintf("pag-%03d", idx),
				UserID:        pagUser.ID,
				PlayedAt:      baseTime.Add(time.Duration(idx/4) * time.Minute),
				Mode:          model.ModeBot,
				OpponentLabel: "Stockfish",
				PlayerColor:   "w",
				WhiteName:     "PaginatedUser",
				BlackName:     "Stockfish",
				Result:        "1-0",
				ResultReason:  "Xeque-mate",
				TimeControl:   "5+0",
				MovesCount:    10,
				PGN:           "1. e4 e5 1-0",
			})
			if upErr != nil {
				errCh <- upErr
			}
		}(i)
	}
	wg.Wait()
	close(errCh)
	for upErr := range errCh {
		t.Fatalf("concurrent upsert failed: %v", upErr)
	}

	p1, err := ms.ListMatches(ctx, pagUser.ID, 100, nil)
	if err != nil {
		t.Fatalf("list page 1: %v", err)
	}
	if len(p1.Matches) != 100 || !p1.HasMore || p1.NextCursor == "" || p1.Stats.TotalGames != 115 || p1.Stats.Wins != 115 {
		t.Fatalf("unexpected page 1: len=%d hasMore=%v cursor=%q stats=%+v", len(p1.Matches), p1.HasMore, p1.NextCursor, p1.Stats)
	}
	cur, err := model.DecodeMatchCursor(p1.NextCursor)
	if err != nil {
		t.Fatalf("decode nextCursor: %v", err)
	}
	p2, err := ms.ListMatches(ctx, pagUser.ID, 50, &cur)
	if err != nil {
		t.Fatalf("list page 2: %v", err)
	}
	if len(p2.Matches) != 15 || p2.HasMore || p2.NextCursor != "" {
		t.Fatalf("unexpected page 2: len=%d hasMore=%v cursor=%q", len(p2.Matches), p2.HasMore, p2.NextCursor)
	}
	seen := make(map[string]bool, 115)
	for _, m := range append(p1.Matches, p2.Matches...) {
		seen[m.ID] = true
	}
	if len(seen) != 115 {
		t.Fatalf("expected 115 unique matches across pages, got %d", len(seen))
	}

	// Password update + DeleteUser cleans up user, matches, and refresh tokens
	if err := ms.UpdateUserPassword(ctx, pagUser.ID, "new-bcrypt-hash"); err != nil {
		t.Fatalf("update password: %v", err)
	}
	updatedPagUser, err := ms.GetUserByID(ctx, pagUser.ID)
	if err != nil || updatedPagUser.PasswordHash != "new-bcrypt-hash" {
		t.Fatalf("expected updated password hash, got %+v err=%v", updatedPagUser, err)
	}
	if err := ms.CreateRefreshToken(ctx, model.RefreshToken{
		UserID:    pagUser.ID,
		TokenHash: "pag-rt-1",
		FamilyID:  "pag-fam",
		ExpiresAt: now.Add(time.Hour),
		CreatedAt: now,
	}); err != nil {
		t.Fatalf("create pag refresh token: %v", err)
	}
	if err := ms.DeleteUser(ctx, pagUser.ID); err != nil {
		t.Fatalf("delete user: %v", err)
	}
	if _, err := ms.GetUserByID(ctx, pagUser.ID); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("expected ErrNotFound after DeleteUser, got %v", err)
	}
	if _, err := ms.RotateRefreshToken(ctx, "pag-rt-1", model.RefreshToken{
		TokenHash: "pag-rt-2",
		ExpiresAt: now.Add(time.Hour),
		CreatedAt: now,
	}, now); !errors.Is(err, store.ErrInvalidRefreshToken) {
		t.Fatalf("expected refresh tokens deleted with user, got %v", err)
	}

	// Verify UpsertMatch and SyncMatches reject missing users without inserting orphan match docs (#27)
	missingUserID := bson.NewObjectID().Hex()
	orphanMatch := m1
	orphanMatch.ID = "orphan-match-1"
	orphanMatch.UserID = missingUserID

	if _, _, err := ms.UpsertMatch(ctx, orphanMatch); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("expected ErrNotFound on UpsertMatch for missing user, got %v", err)
	}
	if _, err := ms.SyncMatches(ctx, missingUserID, []model.Match{orphanMatch}); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("expected ErrNotFound on SyncMatches for missing user, got %v", err)
	}
	if _, _, err := ms.UpdateMatchAccuracy(ctx, missingUserID, orphanMatch.ID, model.MatchAccuracy{White: &w}); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("expected no orphan match document to exist for missing user, got err=%v", err)
	}
}

func TestMongoStore_DropsLegacyUniqueIndexesCausingDuplicateNull500(t *testing.T) {
	uri := os.Getenv("TEST_MONGO_URI")
	if uri == "" {
		t.Skip("TEST_MONGO_URI not set; skipping live MongoDB legacy index migration test")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	dbName := fmt.Sprintf("oc_leg_%d", time.Now().UnixNano())
	rawClient, err := mongo.Connect(options.Client().ApplyURI(uri))
	if err != nil {
		t.Fatalf("connect raw mongo client: %v", err)
	}
	defer func() {
		_ = rawClient.Database(dbName).Drop(context.Background())
		_ = rawClient.Disconnect(context.Background())
	}()

	// Seed legacy unique index playerId_1_matchId_1 from earlier schema that caused
	// E11000 duplicate key error { playerId: null, matchId: null } on 2nd+ match save.
	matchesColl := rawClient.Database(dbName).Collection("matches")
	_, err = matchesColl.Indexes().CreateMany(ctx, []mongo.IndexModel{
		{
			Keys:    bson.D{{Key: "playerId", Value: 1}, {Key: "matchId", Value: 1}},
			Options: options.Index().SetName("playerId_1_matchId_1").SetUnique(true),
		},
		{
			Keys:    bson.D{{Key: "playerId", Value: 1}, {Key: "playedAt", Value: -1}},
			Options: options.Index().SetName("playerId_1_playedAt_-1"),
		},
	})
	if err != nil {
		t.Fatalf("seed legacy indexes: %v", err)
	}

	ms, err := store.NewMongoStore(ctx, uri, dbName)
	if err != nil {
		t.Fatalf("NewMongoStore with legacy indexes: %v", err)
	}
	defer func() {
		_ = ms.Close(context.Background())
	}()

	user, err := ms.CreateUser(ctx, "RookCommander", "hashed-pw")
	if err != nil {
		t.Fatalf("create user: %v", err)
	}

	// Upserting 2+ matches (including explicit null accuracy fields) must succeed without E11000
	for i := 1; i <= 3; i++ {
		m, err := (model.MatchInput{
			ID:            fmt.Sprintf("legacy-heal-%d", i),
			PlayedAt:      fmt.Sprintf("2026-12-07T19:0%d:00Z", i),
			Mode:          model.ModeBot,
			OpponentLabel: "Bot treinador (1320 Elo)",
			PlayerColor:   "w",
			WhiteName:     "RookCommander",
			BlackName:     "Bot treinador",
			Result:        "1-0",
			ResultReason:  "Xeque-mate",
			TimeControl:   "Sem relógio",
			MovesCount:    12,
			Accuracy:      &model.MatchAccuracy{White: nil, Black: nil},
			PGN:           "1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0",
		}).ToMatch(user.ID)
		if err != nil {
			t.Fatalf("to match %d: %v", i, err)
		}
		if _, _, err := ms.UpsertMatch(ctx, m); err != nil {
			t.Fatalf("upsert match %d failed (legacy index still present?): %v", i, err)
		}
	}
}
