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

	// Re-syncing without accuracy must preserve existing accuracy in MongoDB
	_, st, err = ms.SyncMatches(ctx, user.ID, []model.Match{m1})
	if err != nil {
		t.Fatalf("sync matches: %v", err)
	}
	if st.AverageAccuracy == nil || *st.AverageAccuracy != 94.2 {
		t.Fatalf("expected preserved AverageAccuracy=94.2 after sync, got %+v", st)
	}

	// Verify user document itself holds persisted stats in MongoDB
	reloadedUser, err := ms.GetUserByID(ctx, user.ID)
	if err != nil {
		t.Fatalf("get user by id: %v", err)
	}
	if reloadedUser.Stats.Wins != 1 || reloadedUser.Stats.AverageAccuracy == nil || *reloadedUser.Stats.AverageAccuracy != 94.2 {
		t.Fatalf("expected persisted stats in users collection, got %+v", reloadedUser.Stats)
	}
}
