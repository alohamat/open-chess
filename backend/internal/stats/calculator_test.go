package stats_test

import (
	"testing"

	"github.com/alohamat/open-chess/backend/internal/model"
	"github.com/alohamat/open-chess/backend/internal/stats"
)

func floatPtr(v float64) *float64 {
	return &v
}

func TestComputePlayerStats_EmptyMatches(t *testing.T) {
	got := stats.ComputePlayerStats(nil)
	if got.TotalGames != 0 || got.RatedGames != 0 || got.Wins != 0 || got.Draws != 0 || got.Losses != 0 {
		t.Fatalf("expected all zero counts, got %+v", got)
	}
	if got.WinRate != 0 {
		t.Fatalf("expected WinRate 0, got %v", got.WinRate)
	}
	if got.AverageAccuracy != nil {
		t.Fatalf("expected nil AverageAccuracy when no games reviewed, got %v", *got.AverageAccuracy)
	}
}

func TestComputePlayerStats_ExcludesLocalFromPersonalMetrics(t *testing.T) {
	matches := []model.Match{
		{
			ID:          "m-bot-win",
			Mode:        model.ModeBot,
			PlayerColor: "w",
			Result:      "1-0",
			Accuracy:    &model.MatchAccuracy{White: floatPtr(90.0), Black: floatPtr(70.0)},
		},
		{
			ID:          "m-online-loss",
			Mode:        model.ModeOnline,
			PlayerColor: "b",
			Result:      "1-0", // white won, player was black => loss
			Accuracy:    &model.MatchAccuracy{White: floatPtr(95.0), Black: floatPtr(80.5)},
		},
		{
			ID:          "m-bot-draw-unreviewed",
			Mode:        model.ModeBot,
			PlayerColor: "b",
			Result:      "1/2-1/2",
			Accuracy:    nil,
		},
		{
			ID:          "m-local-ignored-for-rate",
			Mode:        model.ModeLocal,
			PlayerColor: "w",
			Result:      "1-0",
			Accuracy:    &model.MatchAccuracy{White: floatPtr(20.0), Black: floatPtr(20.0)},
		},
	}

	got := stats.ComputePlayerStats(matches)

	if got.TotalGames != 4 {
		t.Fatalf("expected TotalGames=4, got %d", got.TotalGames)
	}
	if got.RatedGames != 3 {
		t.Fatalf("expected RatedGames=3 (bot + online), got %d", got.RatedGames)
	}
	if got.Wins != 1 || got.Draws != 1 || got.Losses != 1 {
		t.Fatalf("expected 1W/1D/1L, got %dW/%dD/%dL", got.Wins, got.Draws, got.Losses)
	}
	if got.WinRate != 33.3 {
		t.Fatalf("expected WinRate=33.3, got %v", got.WinRate)
	}
	if got.ReviewedGames != 2 {
		t.Fatalf("expected ReviewedGames=2, got %d", got.ReviewedGames)
	}
	// Player accuracies: 90.0 (white) and 80.5 (black) => average = 85.25 => rounded 1 decimal = 85.3
	if got.AverageAccuracy == nil || *got.AverageAccuracy != 85.3 {
		t.Fatalf("expected AverageAccuracy=85.3, got %v", got.AverageAccuracy)
	}
}
