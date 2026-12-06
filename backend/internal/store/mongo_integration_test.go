package store_test

import (
	"context"
	"errors"
	"fmt"
	"os"
	"testing"
	"time"

	"github.com/alohamat/open-chess/backend/internal/model"
	"github.com/alohamat/open-chess/backend/internal/store"
	"go.mongodb.org/mongo-driver/v2/bson"
)

func TestMongoStore_Integration(t *testing.T) {
	uri := os.Getenv("TEST_MONGO_URI")
	if uri == "" {
		t.Skip("TEST_MONGO_URI not set; skipping live MongoDB integration test")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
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

	synced, st, err := ms.SyncMatches(ctx, user.ID, []model.Match{m1, m2, m3})
	if err != nil {
		t.Fatalf("sync matches: %v", err)
	}
	if len(synced) != 3 {
		t.Fatalf("expected 3 synced matches, got %d", len(synced))
	}
	// TotalGames=3 (local+bot+online), RatedGames=2 (m1 win, m2 loss), WinRate=50.0, AvgAcc=(94.2+60.0)/2=77.1
	if st.TotalGames != 3 || st.RatedGames != 2 || st.Wins != 1 || st.Losses != 1 || st.Draws != 0 || st.WinRate != 50.0 {
		t.Fatalf("unexpected aggregated stats after batch sync: %+v", st)
	}
	if st.ReviewedGames != 2 || st.AverageAccuracy == nil || *st.AverageAccuracy != 77.1 {
		t.Fatalf("expected preserved+aggregated AverageAccuracy=77.1, got %+v", st)
	}

	// Empty sync batch must succeed without BulkWrite error
	if _, emptySt, err := ms.SyncMatches(ctx, user.ID, nil); err != nil {
		t.Fatalf("empty sync matches failed: %v", err)
	} else if emptySt.TotalGames != 3 {
		t.Fatalf("expected TotalGames=3 on empty sync, got %+v", emptySt)
	}

	// Verify user document itself holds persisted stats in MongoDB
	reloadedUser, err := ms.GetUserByID(ctx, user.ID)
	if err != nil {
		t.Fatalf("get user by id: %v", err)
	}
	if reloadedUser.Stats.Wins != 1 || reloadedUser.Stats.Losses != 1 || reloadedUser.Stats.AverageAccuracy == nil || *reloadedUser.Stats.AverageAccuracy != 77.1 {
		t.Fatalf("expected persisted stats in users collection, got %+v", reloadedUser.Stats)
	}

	// Verify UpsertMatch and SyncMatches reject missing users without inserting orphan match docs (#27)
	missingUserID := bson.NewObjectID().Hex()
	orphanMatch := m1
	orphanMatch.ID = "orphan-match-1"
	orphanMatch.UserID = missingUserID

	if _, _, err := ms.UpsertMatch(ctx, orphanMatch); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("expected ErrNotFound on UpsertMatch for missing user, got %v", err)
	}
	if _, _, err := ms.SyncMatches(ctx, missingUserID, []model.Match{orphanMatch}); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("expected ErrNotFound on SyncMatches for missing user, got %v", err)
	}
	if _, _, err := ms.UpdateMatchAccuracy(ctx, missingUserID, orphanMatch.ID, model.MatchAccuracy{White: &w}); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("expected no orphan match document to exist for missing user, got err=%v", err)
	}
}
