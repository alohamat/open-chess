package stats

import (
	"math"

	"github.com/alohamat/open-chess/backend/internal/model"
)

func roundOneDecimal(v float64) float64 {
	return math.Round(v*10) / 10
}

// ComputePlayerStats calculates aggregated player performance metrics.
// TotalGames counts all saved matches; personal metrics (RatedGames, Wins, Draws,
// Losses, WinRate, AverageAccuracy, ReviewedGames) count only "bot" and "online" matches.
func ComputePlayerStats(matches []model.Match) model.PlayerStats {
	out := model.PlayerStats{
		TotalGames: len(matches),
	}

	var accuracySum float64
	for _, m := range matches {
		if m.Mode != model.ModeBot && m.Mode != model.ModeOnline {
			continue
		}

		out.RatedGames++
		if m.Result == "1/2-1/2" {
			out.Draws++
		} else if (m.Result == "1-0" && m.PlayerColor == "w") || (m.Result == "0-1" && m.PlayerColor == "b") {
			out.Wins++
		} else {
			out.Losses++
		}

		if m.Accuracy != nil {
			var playerAcc *float64
			if m.PlayerColor == "w" {
				playerAcc = m.Accuracy.White
			} else {
				playerAcc = m.Accuracy.Black
			}
			if playerAcc != nil && !math.IsNaN(*playerAcc) && !math.IsInf(*playerAcc, 0) {
				out.ReviewedGames++
				accuracySum += *playerAcc
			}
		}
	}

	if out.RatedGames > 0 {
		out.WinRate = roundOneDecimal((float64(out.Wins) / float64(out.RatedGames)) * 100)
	}

	if out.ReviewedGames > 0 {
		avg := roundOneDecimal(accuracySum / float64(out.ReviewedGames))
		out.AverageAccuracy = &avg
	}

	return out
}
