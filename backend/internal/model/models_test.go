package model_test

import (
	"strings"
	"testing"

	"github.com/alohamat/open-chess/backend/internal/model"
)

func validMatchInput() model.MatchInput {
	return model.MatchInput{
		ID:            "match-1",
		PlayedAt:      "2026-12-06T12:00:00Z",
		Mode:          model.ModeBot,
		OpponentLabel: "Stockfish (1320 Elo)",
		PlayerColor:   "w",
		WhiteName:     "Kasparov",
		BlackName:     "Stockfish",
		Result:        "1-0",
		ResultReason:  "Xeque-mate",
		TimeControl:   "5+0",
		MovesCount:    20,
		PGN:           "1. e4 e5 2. Nf3 Nc6 1-0",
	}
}

func TestMatchInputToMatch_AcceptsMaxBoundaryLengths(t *testing.T) {
	in := validMatchInput()
	in.PGN = strings.Repeat("a", model.MaxPGNLength)
	in.OpponentLabel = strings.Repeat("o", model.MaxOpponentLabelLength)
	in.WhiteName = strings.Repeat("w", model.MaxPlayerNameLength)
	in.BlackName = strings.Repeat("b", model.MaxPlayerNameLength)
	in.ResultReason = strings.Repeat("r", model.MaxResultReasonLength)
	in.TimeControl = strings.Repeat("t", model.MaxTimeControlLength)

	if _, err := in.ToMatch("user-1"); err != nil {
		t.Fatalf("expected boundary lengths to be accepted, got error: %v", err)
	}
}

func TestMatchInputToMatch_RejectsOversizedFields(t *testing.T) {
	cases := []struct {
		name   string
		mutate func(*model.MatchInput)
	}{
		{
			name: "PGN exceeds limit",
			mutate: func(in *model.MatchInput) {
				in.PGN = strings.Repeat("a", model.MaxPGNLength+1)
			},
		},
		{
			name: "OpponentLabel exceeds limit",
			mutate: func(in *model.MatchInput) {
				in.OpponentLabel = strings.Repeat("o", model.MaxOpponentLabelLength+1)
			},
		},
		{
			name: "WhiteName exceeds limit",
			mutate: func(in *model.MatchInput) {
				in.WhiteName = strings.Repeat("w", model.MaxPlayerNameLength+1)
			},
		},
		{
			name: "BlackName exceeds limit",
			mutate: func(in *model.MatchInput) {
				in.BlackName = strings.Repeat("b", model.MaxPlayerNameLength+1)
			},
		},
		{
			name: "ResultReason exceeds limit",
			mutate: func(in *model.MatchInput) {
				in.ResultReason = strings.Repeat("r", model.MaxResultReasonLength+1)
			},
		},
		{
			name: "TimeControl exceeds limit",
			mutate: func(in *model.MatchInput) {
				in.TimeControl = strings.Repeat("t", model.MaxTimeControlLength+1)
			},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			in := validMatchInput()
			tc.mutate(&in)
			if _, err := in.ToMatch("user-1"); err == nil {
				t.Fatalf("expected error for %s, got nil", tc.name)
			}
		})
	}
}
