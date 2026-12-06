package store

import (
	"context"
	"errors"
	"time"

	"github.com/alohamat/open-chess/backend/internal/model"
)

var (
	ErrUsernameTaken       = errors.New("nome de usuário já está em uso")
	ErrNotFound            = errors.New("registro não encontrado")
	ErrInvalidRefreshToken = errors.New("sessão de atualização inválida ou expirada")
)

type MatchPage struct {
	Matches    []model.Match
	Stats      model.PlayerStats
	NextCursor string
	HasMore    bool
}

type Store interface {
	Ping(ctx context.Context) error
	CreateUser(ctx context.Context, username, passwordHash string) (model.User, error)
	GetUserByUsername(ctx context.Context, username string) (model.User, error)
	GetUserByID(ctx context.Context, userID string) (model.User, error)
	UpdateUserPassword(ctx context.Context, userID, newPasswordHash string) error
	DeleteUser(ctx context.Context, userID string) error

	CreateRefreshToken(ctx context.Context, token model.RefreshToken) error
	RotateRefreshToken(ctx context.Context, oldTokenHash string, newToken model.RefreshToken, now time.Time) (model.RefreshToken, error)
	RevokeRefreshToken(ctx context.Context, tokenHash string, now time.Time) error
	RevokeAllUserRefreshTokens(ctx context.Context, userID string, now time.Time) error

	ListMatches(ctx context.Context, userID string, limit int, before *model.MatchCursor) (MatchPage, error)
	UpsertMatch(ctx context.Context, match model.Match) (model.Match, model.PlayerStats, error)
	SyncMatches(ctx context.Context, userID string, matches []model.Match) (MatchPage, error)
	UpdateMatchAccuracy(ctx context.Context, userID, matchID string, accuracy model.MatchAccuracy) (model.Match, model.PlayerStats, error)
	DeleteMatch(ctx context.Context, userID, matchID string) (model.PlayerStats, error)
	ClearMatches(ctx context.Context, userID string) (model.PlayerStats, error)
}
