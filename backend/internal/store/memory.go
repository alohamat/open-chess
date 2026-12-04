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
	mu      sync.Mutex
	nextSeq int
	users   map[string]model.User
	byLower map[string]string
	matches map[string]map[string]model.Match // userID -> matchID -> Match
}

func NewMemoryStore() *MemoryStore {
	return &MemoryStore{
		users:   make(map[string]model.User),
		byLower: make(map[string]string),
		matches: make(map[string]map[string]model.Match),
	}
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

func (s *MemoryStore) sortedMatchesLocked(userID string, limit int) []model.Match {
	bucket := s.matches[userID]
	out := make([]model.Match, 0, len(bucket))
	for _, m := range bucket {
		out = append(out, m)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].PlayedAt.Equal(out[j].PlayedAt) {
			return out[i].ID > out[j].ID
		}
		return out[i].PlayedAt.After(out[j].PlayedAt)
	})
	if limit > 0 && len(out) > limit {
		return out[:limit]
	}
	return out
}

func (s *MemoryStore) recomputeStatsLocked(userID string) (model.PlayerStats, error) {
	u, ok := s.users[userID]
	if !ok {
		return model.PlayerStats{}, ErrNotFound
	}
	all := s.sortedMatchesLocked(userID, 0)
	computed := stats.ComputePlayerStats(all)
	u.Stats = computed
	u.UpdatedAt = time.Now().UTC()
	s.users[userID] = u
	return computed, nil
}

func (s *MemoryStore) ListMatches(_ context.Context, userID string, limit int) ([]model.Match, model.PlayerStats, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	u, ok := s.users[userID]
	if !ok {
		return nil, model.PlayerStats{}, ErrNotFound
	}
	return s.sortedMatchesLocked(userID, limit), u.Stats, nil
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

func (s *MemoryStore) SyncMatches(_ context.Context, userID string, incoming []model.Match) ([]model.Match, model.PlayerStats, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if _, ok := s.users[userID]; !ok {
		return nil, model.PlayerStats{}, ErrNotFound
	}
	for _, m := range incoming {
		m.UserID = userID
		s.upsertOneLocked(m)
	}
	st, err := s.recomputeStatsLocked(userID)
	if err != nil {
		return nil, model.PlayerStats{}, err
	}
	return s.sortedMatchesLocked(userID, 100), st, nil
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
