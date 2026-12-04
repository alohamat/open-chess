package store

import (
	"context"
	"errors"

	"github.com/alohamat/open-chess/backend/internal/model"
)

var (
	ErrUsernameTaken = errors.New("nome de usuário já está em uso")
	ErrNotFound      = errors.New("registro não encontrado")
)

type Store interface {
	CreateUser(ctx context.Context, username, passwordHash string) (model.User, error)
	GetUserByUsername(ctx context.Context, username string) (model.User, error)
	GetUserByID(ctx context.Context, userID string) (model.User, error)
	ListMatches(ctx context.Context, userID string, limit int) ([]model.Match, model.PlayerStats, error)
	UpsertMatch(ctx context.Context, match model.Match) (model.Match, model.PlayerStats, error)
	SyncMatches(ctx context.Context, userID string, matches []model.Match) ([]model.Match, model.PlayerStats, error)
	UpdateMatchAccuracy(ctx context.Context, userID, matchID string, accuracy model.MatchAccuracy) (model.Match, model.PlayerStats, error)
	DeleteMatch(ctx context.Context, userID, matchID string) (model.PlayerStats, error)
	ClearMatches(ctx context.Context, userID string) (model.PlayerStats, error)
}
