package store

import (
	"context"
	"fmt"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/alohamat/open-chess/backend/internal/model"
	"github.com/alohamat/open-chess/backend/internal/stats"
)

type MemoryStore struct {
	mu            sync.Mutex
	nextSeq       int
	users         map[string]model.User
	byLower       map[string]string
	matches       map[string]map[string]model.Match // userID -> matchID -> Match
	refreshTokens map[string]model.RefreshToken     // tokenHash -> RefreshToken
}

func NewMemoryStore() *MemoryStore {
	return &MemoryStore{
		users:         make(map[string]model.User),
		byLower:       make(map[string]string),
		matches:       make(map[string]map[string]model.Match),
		refreshTokens: make(map[string]model.RefreshToken),
	}
}

func (s *MemoryStore) Ping(_ context.Context) error {
	return nil
}

func (s *MemoryStore) CreateUser(_ context.Context, username, passwordHash string) (model.User, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	lower := strings.ToLower(strings.TrimSpace(username))
	if _, exists := s.byLower[lower]; exists {
		return model.User{}, ErrUsernameTaken
	}

	s.nextSeq++
	now := time.Now().UTC()
	u := model.User{
		ID:           fmt.Sprintf("user-%d", s.nextSeq),
		Username:     strings.TrimSpace(username),
		PasswordHash: passwordHash,
		Stats:        model.PlayerStats{},
		CreatedAt:    now,
		UpdatedAt:    now,
	}
	s.users[u.ID] = u
	s.byLower[lower] = u.ID
	s.matches[u.ID] = make(map[string]model.Match)
	return u, nil
}

func (s *MemoryStore) GetUserByUsername(_ context.Context, username string) (model.User, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	id, ok := s.byLower[strings.ToLower(strings.TrimSpace(username))]
	if !ok {
		return model.User{}, ErrNotFound
	}
	return s.users[id], nil
}

func (s *MemoryStore) GetUserByID(_ context.Context, userID string) (model.User, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	u, ok := s.users[userID]
	if !ok {
		return model.User{}, ErrNotFound
	}
	return u, nil
}

func (s *MemoryStore) UpdateUserPassword(_ context.Context, userID, newPasswordHash string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	u, ok := s.users[userID]
	if !ok {
		return ErrNotFound
	}
	u.PasswordHash = newPasswordHash
	u.UpdatedAt = time.Now().UTC()
	s.users[userID] = u
	return nil
}

func (s *MemoryStore) DeleteUser(_ context.Context, userID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	u, ok := s.users[userID]
	if !ok {
		return ErrNotFound
	}
	delete(s.users, userID)
	delete(s.byLower, strings.ToLower(strings.TrimSpace(u.Username)))
	delete(s.matches, userID)
	for hash, tok := range s.refreshTokens {
		if tok.UserID == userID {
			delete(s.refreshTokens, hash)
		}
	}
	return nil
}

func (s *MemoryStore) CreateRefreshToken(_ context.Context, token model.RefreshToken) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	if _, ok := s.users[token.UserID]; !ok {
		return ErrNotFound
	}
	s.nextSeq++
	if token.ID == "" {
		token.ID = fmt.Sprintf("rt-%d", s.nextSeq)
	}
	if token.CreatedAt.IsZero() {
		token.CreatedAt = time.Now().UTC()
	}
	s.refreshTokens[token.TokenHash] = token
	return nil
}

func (s *MemoryStore) revokeFamilyLocked(familyID string, now time.Time) {
	if familyID == "" {
		return
	}
	ts := now.UTC()
	for hash, tok := range s.refreshTokens {
		if tok.FamilyID == familyID && tok.RevokedAt == nil {
			revoked := ts
			tok.RevokedAt = &revoked
			s.refreshTokens[hash] = tok
		}
	}
}

func (s *MemoryStore) RotateRefreshToken(_ context.Context, oldTokenHash string, newToken model.RefreshToken, now time.Time) (model.RefreshToken, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	ts := now.UTC()
	oldTok, ok := s.refreshTokens[oldTokenHash]
	if !ok {
		return model.RefreshToken{}, ErrInvalidRefreshToken
	}
	if oldTok.RevokedAt != nil {
		s.revokeFamilyLocked(oldTok.FamilyID, ts)
		return model.RefreshToken{}, ErrInvalidRefreshToken
	}
	if !oldTok.ExpiresAt.After(ts) {
		return model.RefreshToken{}, ErrInvalidRefreshToken
	}
	if _, exists := s.users[oldTok.UserID]; !exists {
		s.revokeFamilyLocked(oldTok.FamilyID, ts)
		return model.RefreshToken{}, ErrInvalidRefreshToken
	}

	revoked := ts
	oldTok.RevokedAt = &revoked
	oldTok.ReplacedByHash = newToken.TokenHash
	s.refreshTokens[oldTokenHash] = oldTok

	s.nextSeq++
	newToken.ID = fmt.Sprintf("rt-%d", s.nextSeq)
	newToken.UserID = oldTok.UserID
	newToken.FamilyID = oldTok.FamilyID
	if newToken.CreatedAt.IsZero() {
		newToken.CreatedAt = ts
	}
	newToken.RevokedAt = nil
	s.refreshTokens[newToken.TokenHash] = newToken
	return newToken, nil
}

func (s *MemoryStore) RevokeRefreshToken(_ context.Context, tokenHash string, now time.Time) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	tok, ok := s.refreshTokens[tokenHash]
	if !ok {
		return nil
	}
	if tok.RevokedAt == nil {
		revoked := now.UTC()
		tok.RevokedAt = &revoked
		s.refreshTokens[tokenHash] = tok
	}
	return nil
}

func (s *MemoryStore) RevokeAllUserRefreshTokens(_ context.Context, userID string, now time.Time) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	ts := now.UTC()
	for hash, tok := range s.refreshTokens {
		if tok.UserID == userID && tok.RevokedAt == nil {
			revoked := ts
			tok.RevokedAt = &revoked
			s.refreshTokens[hash] = tok
		}
	}
	return nil
}

func matchAfterCursor(m model.Match, before *model.MatchCursor) bool {
	if before == nil {
		return true
	}
	if m.PlayedAt.Before(before.PlayedAt) {
		return true
	}
	if before.ID != "" && m.PlayedAt.Equal(before.PlayedAt) && m.ID < before.ID {
		return true
	}
	return false
}

func (s *MemoryStore) sortedMatchesPageLocked(userID string, limit int, before *model.MatchCursor) ([]model.Match, string, bool) {
	bucket := s.matches[userID]
	out := make([]model.Match, 0, len(bucket))
	for _, m := range bucket {
		if matchAfterCursor(m, before) {
			out = append(out, m)
		}
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].PlayedAt.Equal(out[j].PlayedAt) {
			return out[i].ID > out[j].ID
		}
		return out[i].PlayedAt.After(out[j].PlayedAt)
	})
	if limit > 0 && len(out) > limit {
		page := out[:limit]
		last := page[len(page)-1]
		return page, model.EncodeMatchCursor(last.PlayedAt, last.ID), true
	}
	return out, "", false
}

func (s *MemoryStore) recomputeStatsLocked(userID string) (model.PlayerStats, error) {
	u, ok := s.users[userID]
	if !ok {
		return model.PlayerStats{}, ErrNotFound
	}
	all, _, _ := s.sortedMatchesPageLocked(userID, 0, nil)
	computed := stats.ComputePlayerStats(all)
	u.Stats = computed
	u.UpdatedAt = time.Now().UTC()
	s.users[userID] = u
	return computed, nil
}

func (s *MemoryStore) ListMatches(_ context.Context, userID string, limit int, before *model.MatchCursor) (MatchPage, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	u, ok := s.users[userID]
	if !ok {
		return MatchPage{}, ErrNotFound
	}
	items, nextCursor, hasMore := s.sortedMatchesPageLocked(userID, limit, before)
	return MatchPage{
		Matches:    items,
		Stats:      u.Stats,
		NextCursor: nextCursor,
		HasMore:    hasMore,
	}, nil
}

func (s *MemoryStore) upsertOneLocked(m model.Match) model.Match {
	bucket, ok := s.matches[m.UserID]
	if !ok {
		bucket = make(map[string]model.Match)
		s.matches[m.UserID] = bucket
	}
	if existing, exists := bucket[m.ID]; exists && m.Accuracy == nil && existing.Accuracy != nil {
		m.Accuracy = existing.Accuracy
	}
	bucket[m.ID] = m
	return m
}

func (s *MemoryStore) UpsertMatch(_ context.Context, match model.Match) (model.Match, model.PlayerStats, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if _, ok := s.users[match.UserID]; !ok {
		return model.Match{}, model.PlayerStats{}, ErrNotFound
	}
	saved := s.upsertOneLocked(match)
	st, err := s.recomputeStatsLocked(match.UserID)
	return saved, st, err
}

func (s *MemoryStore) SyncMatches(_ context.Context, userID string, incoming []model.Match) (MatchPage, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if _, ok := s.users[userID]; !ok {
		return MatchPage{}, ErrNotFound
	}
	for _, m := range incoming {
		m.UserID = userID
		s.upsertOneLocked(m)
	}
	st, err := s.recomputeStatsLocked(userID)
	if err != nil {
		return MatchPage{}, err
	}
	items, nextCursor, hasMore := s.sortedMatchesPageLocked(userID, 100, nil)
	return MatchPage{
		Matches:    items,
		Stats:      st,
		NextCursor: nextCursor,
		HasMore:    hasMore,
	}, nil
}

func (s *MemoryStore) UpdateMatchAccuracy(_ context.Context, userID, matchID string, accuracy model.MatchAccuracy) (model.Match, model.PlayerStats, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	bucket, ok := s.matches[userID]
	if !ok {
		return model.Match{}, model.PlayerStats{}, ErrNotFound
	}
	m, exists := bucket[matchID]
	if !exists {
		return model.Match{}, model.PlayerStats{}, ErrNotFound
	}
	accCopy := accuracy
	m.Accuracy = &accCopy
	bucket[matchID] = m
	st, err := s.recomputeStatsLocked(userID)
	return m, st, err
}

func (s *MemoryStore) DeleteMatch(_ context.Context, userID, matchID string) (model.PlayerStats, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	bucket, ok := s.matches[userID]
	if !ok {
		return model.PlayerStats{}, ErrNotFound
	}
	if _, exists := bucket[matchID]; !exists {
		return model.PlayerStats{}, ErrNotFound
	}
	delete(bucket, matchID)
	return s.recomputeStatsLocked(userID)
}

func (s *MemoryStore) ClearMatches(_ context.Context, userID string) (model.PlayerStats, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if _, ok := s.users[userID]; !ok {
		return model.PlayerStats{}, ErrNotFound
	}
	s.matches[userID] = make(map[string]model.Match)
	return s.recomputeStatsLocked(userID)
}
