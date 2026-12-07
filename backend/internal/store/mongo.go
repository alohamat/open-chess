package store

import (
	"context"
	"errors"
	"strings"
	"sync"
	"time"

	"github.com/alohamat/open-chess/backend/internal/model"
	"github.com/alohamat/open-chess/backend/internal/stats"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"
)

type userLockEntry struct {
	mu   sync.Mutex
	refs int
}

// keyedMutex serializes per-user match writes and stats recomputations in-process
// without leaking entries or blocking unrelated users. When scaling horizontally
// across multiple backend instances, MongoDB must run as a replica set and
// multi-document mutations + stats updates can be wrapped in a session transaction.
type keyedMutex struct {
	mu    sync.Mutex
	locks map[string]*userLockEntry
}

func newKeyedMutex() *keyedMutex {
	return &keyedMutex{
		locks: make(map[string]*userLockEntry),
	}
}

func (k *keyedMutex) lock(key string) func() {
	k.mu.Lock()
	entry, ok := k.locks[key]
	if !ok {
		entry = &userLockEntry{}
		k.locks[key] = entry
	}
	entry.refs++
	k.mu.Unlock()

	entry.mu.Lock()
	return func() {
		entry.mu.Unlock()
		k.mu.Lock()
		entry.refs--
		if entry.refs == 0 {
			delete(k.locks, key)
		}
		k.mu.Unlock()
	}
}

type mongoUserDoc struct {
	ID            bson.ObjectID     `bson:"_id,omitempty"`
	Username      string            `bson:"username"`
	UsernameLower string            `bson:"usernameLower"`
	PasswordHash  string            `bson:"passwordHash"`
	Stats         model.PlayerStats `bson:"stats"`
	CreatedAt     time.Time         `bson:"createdAt"`
	UpdatedAt     time.Time         `bson:"updatedAt"`
}

func (d mongoUserDoc) toModel() model.User {
	return model.User{
		ID:           d.ID.Hex(),
		Username:     d.Username,
		PasswordHash: d.PasswordHash,
		Stats:        d.Stats,
		CreatedAt:    d.CreatedAt,
		UpdatedAt:    d.UpdatedAt,
	}
}

type mongoMatchDoc struct {
	ID            bson.ObjectID        `bson:"_id,omitempty"`
	UserID        bson.ObjectID        `bson:"userId"`
	ClientMatchID string               `bson:"clientMatchId"`
	PlayedAt      time.Time            `bson:"playedAt"`
	Mode          model.MatchMode      `bson:"mode"`
	OpponentLabel string               `bson:"opponentLabel"`
	PlayerColor   string               `bson:"playerColor"`
	WhiteName     string               `bson:"whiteName"`
	BlackName     string               `bson:"blackName"`
	Result        string               `bson:"result"`
	ResultReason  string               `bson:"resultReason"`
	TimeControl   string               `bson:"timeControl"`
	MovesCount    int                  `bson:"movesCount"`
	Accuracy      *model.MatchAccuracy `bson:"accuracy,omitempty"`
	PGN           string               `bson:"pgn"`
	CreatedAt     time.Time            `bson:"createdAt"`
	UpdatedAt     time.Time            `bson:"updatedAt"`
}

func (d mongoMatchDoc) toModel() model.Match {
	return model.Match{
		ID:            d.ClientMatchID,
		UserID:        d.UserID.Hex(),
		PlayedAt:      d.PlayedAt,
		Mode:          d.Mode,
		OpponentLabel: d.OpponentLabel,
		PlayerColor:   d.PlayerColor,
		WhiteName:     d.WhiteName,
		BlackName:     d.BlackName,
		Result:        d.Result,
		ResultReason:  d.ResultReason,
		TimeControl:   d.TimeControl,
		MovesCount:    d.MovesCount,
		Accuracy:      d.Accuracy,
		PGN:           d.PGN,
	}
}

type mongoRefreshTokenDoc struct {
	ID             bson.ObjectID `bson:"_id,omitempty"`
	UserID         bson.ObjectID `bson:"userId"`
	TokenHash      string        `bson:"tokenHash"`
	FamilyID       string        `bson:"familyId"`
	ExpiresAt      time.Time     `bson:"expiresAt"`
	RevokedAt      *time.Time    `bson:"revokedAt"`
	ReplacedByHash string        `bson:"replacedByHash,omitempty"`
	CreatedAt      time.Time     `bson:"createdAt"`
}

func (d mongoRefreshTokenDoc) toModel() model.RefreshToken {
	return model.RefreshToken{
		ID:             d.ID.Hex(),
		UserID:         d.UserID.Hex(),
		TokenHash:      d.TokenHash,
		FamilyID:       d.FamilyID,
		ExpiresAt:      d.ExpiresAt,
		RevokedAt:      d.RevokedAt,
		ReplacedByHash: d.ReplacedByHash,
		CreatedAt:      d.CreatedAt,
	}
}

type MongoStore struct {
	client        *mongo.Client
	db            *mongo.Database
	users         *mongo.Collection
	matches       *mongo.Collection
	refreshTokens *mongo.Collection
	userLocks     *keyedMutex
}

func NewMongoStore(ctx context.Context, uri, dbName string) (*MongoStore, error) {
	client, err := mongo.Connect(options.Client().ApplyURI(uri))
	if err != nil {
		return nil, err
	}
	if err := client.Ping(ctx, nil); err != nil {
		_ = client.Disconnect(ctx)
		return nil, err
	}

	db := client.Database(dbName)
	s := &MongoStore{
		client:        client,
		db:            db,
		users:         db.Collection("users"),
		matches:       db.Collection("matches"),
		refreshTokens: db.Collection("refresh_tokens"),
		userLocks:     newKeyedMutex(),
	}
	if err := s.ensureIndexes(ctx); err != nil {
		_ = client.Disconnect(ctx)
		return nil, err
	}
	return s, nil
}

const (
	idxUsersUsernameLower         = "usernameLower_1"
	idxMatchesUserClientMatch     = "userId_1_clientMatchId_1"
	idxMatchesUserPlayedAtMatchID = "userId_1_playedAt_-1_clientMatchId_-1"
	idxRefreshTokenHash           = "tokenHash_1"
	idxRefreshUserID              = "userId_1"
	idxRefreshFamilyID            = "familyId_1"
	idxRefreshExpiresAt           = "expiresAt_1"
)

func dropObsoleteIndexes(ctx context.Context, coll *mongo.Collection, keep map[string]bool) error {
	cur, err := coll.Indexes().List(ctx)
	if err != nil {
		var cmdErr mongo.CommandError
		if errors.As(err, &cmdErr) && cmdErr.Code == 26 {
			return nil
		}
		return err
	}
	defer cur.Close(ctx)

	var specs []struct {
		Name string `bson:"name"`
	}
	if err := cur.All(ctx, &specs); err != nil {
		return err
	}
	for _, spec := range specs {
		if spec.Name == "" || spec.Name == "_id_" || keep[spec.Name] {
			continue
		}
		if err := coll.Indexes().DropOne(ctx, spec.Name); err != nil {
			var cmdErr mongo.CommandError
			if errors.As(err, &cmdErr) && cmdErr.Code == 27 {
				continue
			}
			return err
		}
	}
	return nil
}

func (s *MongoStore) ensureIndexes(ctx context.Context) error {
	if err := dropObsoleteIndexes(ctx, s.users, map[string]bool{
		idxUsersUsernameLower: true,
	}); err != nil {
		return err
	}
	_, err := s.users.Indexes().CreateOne(ctx, mongo.IndexModel{
		Keys:    bson.D{{Key: "usernameLower", Value: 1}},
		Options: options.Index().SetName(idxUsersUsernameLower).SetUnique(true),
	})
	if err != nil {
		return err
	}

	if err := dropObsoleteIndexes(ctx, s.matches, map[string]bool{
		idxMatchesUserClientMatch:     true,
		idxMatchesUserPlayedAtMatchID: true,
	}); err != nil {
		return err
	}
	_, err = s.matches.Indexes().CreateMany(ctx, []mongo.IndexModel{
		{
			Keys:    bson.D{{Key: "userId", Value: 1}, {Key: "clientMatchId", Value: 1}},
			Options: options.Index().SetName(idxMatchesUserClientMatch).SetUnique(true),
		},
		{
			Keys:    bson.D{{Key: "userId", Value: 1}, {Key: "playedAt", Value: -1}, {Key: "clientMatchId", Value: -1}},
			Options: options.Index().SetName(idxMatchesUserPlayedAtMatchID),
		},
	})
	if err != nil {
		return err
	}

	if err := dropObsoleteIndexes(ctx, s.refreshTokens, map[string]bool{
		idxRefreshTokenHash: true,
		idxRefreshUserID:    true,
		idxRefreshFamilyID:  true,
		idxRefreshExpiresAt: true,
	}); err != nil {
		return err
	}
	_, err = s.refreshTokens.Indexes().CreateMany(ctx, []mongo.IndexModel{
		{
			Keys:    bson.D{{Key: "tokenHash", Value: 1}},
			Options: options.Index().SetName(idxRefreshTokenHash).SetUnique(true),
		},
		{
			Keys:    bson.D{{Key: "userId", Value: 1}},
			Options: options.Index().SetName(idxRefreshUserID),
		},
		{
			Keys:    bson.D{{Key: "familyId", Value: 1}},
			Options: options.Index().SetName(idxRefreshFamilyID),
		},
		{
			Keys:    bson.D{{Key: "expiresAt", Value: 1}},
			Options: options.Index().SetName(idxRefreshExpiresAt).SetExpireAfterSeconds(0),
		},
	})
	return err
}

func (s *MongoStore) Ping(ctx context.Context) error {
	return s.client.Ping(ctx, nil)
}

func (s *MongoStore) Close(ctx context.Context) error {
	return s.client.Disconnect(ctx)
}

func (s *MongoStore) DropDatabase(ctx context.Context) error {
	return s.db.Drop(ctx)
}

func (s *MongoStore) CreateUser(ctx context.Context, username, passwordHash string) (model.User, error) {
	trimmed := strings.TrimSpace(username)
	now := time.Now().UTC()
	doc := mongoUserDoc{
		ID:            bson.NewObjectID(),
		Username:      trimmed,
		UsernameLower: strings.ToLower(trimmed),
		PasswordHash:  passwordHash,
		Stats:         model.PlayerStats{},
		CreatedAt:     now,
		UpdatedAt:     now,
	}

	_, err := s.users.InsertOne(ctx, doc)
	if err != nil {
		if mongo.IsDuplicateKeyError(err) {
			return model.User{}, ErrUsernameTaken
		}
		return model.User{}, err
	}
	return doc.toModel(), nil
}

func (s *MongoStore) GetUserByUsername(ctx context.Context, username string) (model.User, error) {
	lower := strings.ToLower(strings.TrimSpace(username))
	var doc mongoUserDoc
	err := s.users.FindOne(ctx, bson.M{"usernameLower": lower}).Decode(&doc)
	if err != nil {
		if errors.Is(err, mongo.ErrNoDocuments) {
			return model.User{}, ErrNotFound
		}
		return model.User{}, err
	}
	return doc.toModel(), nil
}

func (s *MongoStore) GetUserByID(ctx context.Context, userID string) (model.User, error) {
	oid, err := bson.ObjectIDFromHex(userID)
	if err != nil {
		return model.User{}, ErrNotFound
	}
	var doc mongoUserDoc
	err = s.users.FindOne(ctx, bson.M{"_id": oid}).Decode(&doc)
	if err != nil {
		if errors.Is(err, mongo.ErrNoDocuments) {
			return model.User{}, ErrNotFound
		}
		return model.User{}, err
	}
	return doc.toModel(), nil
}

func (s *MongoStore) UpdateUserPassword(ctx context.Context, userID, newPasswordHash string) error {
	oid, err := bson.ObjectIDFromHex(userID)
	if err != nil {
		return ErrNotFound
	}
	unlock := s.userLocks.lock(oid.Hex())
	defer unlock()

	res, err := s.users.UpdateOne(
		ctx,
		bson.M{"_id": oid},
		bson.M{"$set": bson.M{"passwordHash": newPasswordHash, "updatedAt": time.Now().UTC()}},
	)
	if err != nil {
		return err
	}
	if res.MatchedCount == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *MongoStore) DeleteUser(ctx context.Context, userID string) error {
	oid, err := bson.ObjectIDFromHex(userID)
	if err != nil {
		return ErrNotFound
	}
	unlock := s.userLocks.lock(oid.Hex())
	defer unlock()

	res, err := s.users.DeleteOne(ctx, bson.M{"_id": oid})
	if err != nil {
		return err
	}
	if res.DeletedCount == 0 {
		return ErrNotFound
	}
	if _, err := s.matches.DeleteMany(ctx, bson.M{"userId": oid}); err != nil {
		return err
	}
	if _, err := s.refreshTokens.DeleteMany(ctx, bson.M{"userId": oid}); err != nil {
		return err
	}
	return nil
}

func (s *MongoStore) CreateRefreshToken(ctx context.Context, token model.RefreshToken) error {
	oid, err := bson.ObjectIDFromHex(token.UserID)
	if err != nil {
		return ErrNotFound
	}
	if err := s.ensureUserExists(ctx, oid); err != nil {
		return err
	}
	createdAt := token.CreatedAt
	if createdAt.IsZero() {
		createdAt = time.Now().UTC()
	}
	doc := mongoRefreshTokenDoc{
		ID:        bson.NewObjectID(),
		UserID:    oid,
		TokenHash: token.TokenHash,
		FamilyID:  token.FamilyID,
		ExpiresAt: token.ExpiresAt.UTC(),
		RevokedAt: nil,
		CreatedAt: createdAt.UTC(),
	}
	_, err = s.refreshTokens.InsertOne(ctx, doc)
	return err
}

func (s *MongoStore) revokeFamily(ctx context.Context, familyID string, now time.Time) error {
	if familyID == "" {
		return nil
	}
	ts := now.UTC()
	_, err := s.refreshTokens.UpdateMany(
		ctx,
		bson.M{"familyId": familyID, "revokedAt": nil},
		bson.M{"$set": bson.M{"revokedAt": ts}},
	)
	return err
}

func (s *MongoStore) RotateRefreshToken(ctx context.Context, oldTokenHash string, newToken model.RefreshToken, now time.Time) (model.RefreshToken, error) {
	ts := now.UTC()

	var existing mongoRefreshTokenDoc
	err := s.refreshTokens.FindOne(ctx, bson.M{"tokenHash": oldTokenHash}).Decode(&existing)
	if err != nil {
		if errors.Is(err, mongo.ErrNoDocuments) {
			return model.RefreshToken{}, ErrInvalidRefreshToken
		}
		return model.RefreshToken{}, err
	}
	if existing.RevokedAt != nil {
		_ = s.revokeFamily(ctx, existing.FamilyID, ts)
		return model.RefreshToken{}, ErrInvalidRefreshToken
	}
	if !existing.ExpiresAt.After(ts) {
		return model.RefreshToken{}, ErrInvalidRefreshToken
	}

	var rotated mongoRefreshTokenDoc
	err = s.refreshTokens.FindOneAndUpdate(
		ctx,
		bson.M{
			"_id":       existing.ID,
			"revokedAt": nil,
			"expiresAt": bson.M{"$gt": ts},
		},
		bson.M{
			"$set": bson.M{
				"revokedAt":      ts,
				"replacedByHash": newToken.TokenHash,
			},
		},
	).Decode(&rotated)
	if err != nil {
		if errors.Is(err, mongo.ErrNoDocuments) {
			_ = s.revokeFamily(ctx, existing.FamilyID, ts)
			return model.RefreshToken{}, ErrInvalidRefreshToken
		}
		return model.RefreshToken{}, err
	}

	if err := s.ensureUserExists(ctx, existing.UserID); err != nil {
		_ = s.revokeFamily(ctx, existing.FamilyID, ts)
		if errors.Is(err, ErrNotFound) {
			return model.RefreshToken{}, ErrInvalidRefreshToken
		}
		return model.RefreshToken{}, err
	}

	createdAt := newToken.CreatedAt
	if createdAt.IsZero() {
		createdAt = ts
	}
	nextDoc := mongoRefreshTokenDoc{
		ID:        bson.NewObjectID(),
		UserID:    existing.UserID,
		TokenHash: newToken.TokenHash,
		FamilyID:  existing.FamilyID,
		ExpiresAt: newToken.ExpiresAt.UTC(),
		RevokedAt: nil,
		CreatedAt: createdAt.UTC(),
	}
	if _, err := s.refreshTokens.InsertOne(ctx, nextDoc); err != nil {
		return model.RefreshToken{}, err
	}
	return nextDoc.toModel(), nil
}

func (s *MongoStore) RevokeRefreshToken(ctx context.Context, tokenHash string, now time.Time) error {
	ts := now.UTC()
	_, err := s.refreshTokens.UpdateOne(
		ctx,
		bson.M{"tokenHash": tokenHash, "revokedAt": nil},
		bson.M{"$set": bson.M{"revokedAt": ts}},
	)
	return err
}

func (s *MongoStore) RevokeAllUserRefreshTokens(ctx context.Context, userID string, now time.Time) error {
	oid, err := bson.ObjectIDFromHex(userID)
	if err != nil {
		return nil
	}
	ts := now.UTC()
	_, err = s.refreshTokens.UpdateMany(
		ctx,
		bson.M{"userId": oid, "revokedAt": nil},
		bson.M{"$set": bson.M{"revokedAt": ts}},
	)
	return err
}

func buildMatchesPaginationFilter(oid bson.ObjectID, before *model.MatchCursor) bson.M {
	filter := bson.M{"userId": oid}
	if before == nil {
		return filter
	}
	if before.ID != "" {
		filter["$or"] = bson.A{
			bson.M{"playedAt": bson.M{"$lt": before.PlayedAt}},
			bson.M{
				"playedAt":      before.PlayedAt,
				"clientMatchId": bson.M{"$lt": before.ID},
			},
		}
	} else {
		filter["playedAt"] = bson.M{"$lt": before.PlayedAt}
	}
	return filter
}

func (s *MongoStore) fetchMatchesPage(ctx context.Context, oid bson.ObjectID, limit int, before *model.MatchCursor) ([]model.Match, string, bool, error) {
	opts := options.Find().SetSort(bson.D{{Key: "playedAt", Value: -1}, {Key: "clientMatchId", Value: -1}})
	if limit > 0 {
		opts.SetLimit(int64(limit + 1))
	}
	cur, err := s.matches.Find(ctx, buildMatchesPaginationFilter(oid, before), opts)
	if err != nil {
		return nil, "", false, err
	}
	defer cur.Close(ctx)

	var docs []mongoMatchDoc
	if err := cur.All(ctx, &docs); err != nil {
		return nil, "", false, err
	}

	hasMore := false
	if limit > 0 && len(docs) > limit {
		hasMore = true
		docs = docs[:limit]
	}

	out := make([]model.Match, 0, len(docs))
	for _, d := range docs {
		out = append(out, d.toModel())
	}

	nextCursor := ""
	if hasMore && len(out) > 0 {
		last := out[len(out)-1]
		nextCursor = model.EncodeMatchCursor(last.PlayedAt, last.ID)
	}
	return out, nextCursor, hasMore, nil
}

type mongoStatsAggDoc struct {
	TotalGames    int     `bson:"totalGames"`
	RatedGames    int     `bson:"ratedGames"`
	Wins          int     `bson:"wins"`
	Draws         int     `bson:"draws"`
	ReviewedGames int     `bson:"reviewedGames"`
	AccuracySum   float64 `bson:"accuracySum"`
}

func buildStatsAggregationPipeline(oid bson.ObjectID) mongo.Pipeline {
	isRatedExpr := bson.D{{Key: "$in", Value: bson.A{"$mode", bson.A{model.ModeBot, model.ModeOnline}}}}
	isWinExpr := bson.D{{Key: "$or", Value: bson.A{
		bson.D{{Key: "$and", Value: bson.A{
			bson.D{{Key: "$eq", Value: bson.A{"$result", "1-0"}}},
			bson.D{{Key: "$eq", Value: bson.A{"$playerColor", "w"}}},
		}}},
		bson.D{{Key: "$and", Value: bson.A{
			bson.D{{Key: "$eq", Value: bson.A{"$result", "0-1"}}},
			bson.D{{Key: "$eq", Value: bson.A{"$playerColor", "b"}}},
		}}},
	}}}
	isDrawExpr := bson.D{{Key: "$eq", Value: bson.A{"$result", "1/2-1/2"}}}
	playerAccExpr := bson.D{{Key: "$cond", Value: bson.A{
		bson.D{{Key: "$eq", Value: bson.A{"$playerColor", "w"}}},
		"$accuracy.white",
		"$accuracy.black",
	}}}

	// Exclude non-numeric, NaN, and +/-Inf values (finite numbers satisfy x - x == 0).
	validAccExpr := bson.D{{Key: "$let", Value: bson.D{
		{Key: "vars", Value: bson.D{
			{Key: "rated", Value: isRatedExpr},
			{Key: "acc", Value: playerAccExpr},
		}},
		{Key: "in", Value: bson.D{{Key: "$cond", Value: bson.A{
			bson.D{{Key: "$and", Value: bson.A{
				"$$rated",
				bson.D{{Key: "$isNumber", Value: "$$acc"}},
			}}},
			bson.D{{Key: "$cond", Value: bson.A{
				bson.D{{Key: "$eq", Value: bson.A{
					bson.D{{Key: "$subtract", Value: bson.A{"$$acc", "$$acc"}}},
					0,
				}}},
				"$$acc",
				nil,
			}}},
			nil,
		}}}},
	}}}

	return mongo.Pipeline{
		{{Key: "$match", Value: bson.D{{Key: "userId", Value: oid}}}},
		{{Key: "$project", Value: bson.D{
			{Key: "_id", Value: 0},
			{Key: "isRated", Value: isRatedExpr},
			{Key: "isWin", Value: isWinExpr},
			{Key: "isDraw", Value: isDrawExpr},
			{Key: "validAcc", Value: validAccExpr},
		}}},
		{{Key: "$group", Value: bson.D{
			{Key: "_id", Value: nil},
			{Key: "totalGames", Value: bson.D{{Key: "$sum", Value: 1}}},
			{Key: "ratedGames", Value: bson.D{{Key: "$sum", Value: bson.D{{Key: "$cond", Value: bson.A{"$isRated", 1, 0}}}}}},
			{Key: "wins", Value: bson.D{{Key: "$sum", Value: bson.D{{Key: "$cond", Value: bson.A{
				bson.D{{Key: "$and", Value: bson.A{"$isRated", "$isWin"}}},
				1,
				0,
			}}}}}},
			{Key: "draws", Value: bson.D{{Key: "$sum", Value: bson.D{{Key: "$cond", Value: bson.A{
				bson.D{{Key: "$and", Value: bson.A{"$isRated", "$isDraw"}}},
				1,
				0,
			}}}}}},
			{Key: "reviewedGames", Value: bson.D{{Key: "$sum", Value: bson.D{{Key: "$cond", Value: bson.A{
				bson.D{{Key: "$ne", Value: bson.A{"$validAcc", nil}}},
				1,
				0,
			}}}}}},
			{Key: "accuracySum", Value: bson.D{{Key: "$sum", Value: bson.D{{Key: "$ifNull", Value: bson.A{"$validAcc", 0}}}}}},
		}}},
	}
}

func (s *MongoStore) recomputeAndPersistStats(ctx context.Context, oid bson.ObjectID) (model.PlayerStats, error) {
	cur, err := s.matches.Aggregate(ctx, buildStatsAggregationPipeline(oid))
	if err != nil {
		return model.PlayerStats{}, err
	}
	defer cur.Close(ctx)

	var aggDocs []mongoStatsAggDoc
	if err := cur.All(ctx, &aggDocs); err != nil {
		return model.PlayerStats{}, err
	}

	var computed model.PlayerStats
	if len(aggDocs) > 0 {
		agg := aggDocs[0]
		computed = stats.FinalizePlayerStats(
			agg.TotalGames,
			agg.RatedGames,
			agg.Wins,
			agg.Draws,
			agg.ReviewedGames,
			agg.AccuracySum,
		)
	}

	res, err := s.users.UpdateOne(
		ctx,
		bson.M{"_id": oid},
		bson.M{"$set": bson.M{"stats": computed, "updatedAt": time.Now().UTC()}},
	)
	if err != nil {
		return model.PlayerStats{}, err
	}
	if res.MatchedCount == 0 {
		return model.PlayerStats{}, ErrNotFound
	}
	return computed, nil
}

func (s *MongoStore) ListMatches(ctx context.Context, userID string, limit int, before *model.MatchCursor) (MatchPage, error) {
	u, err := s.GetUserByID(ctx, userID)
	if err != nil {
		return MatchPage{}, err
	}
	oid, _ := bson.ObjectIDFromHex(userID)
	list, nextCursor, hasMore, err := s.fetchMatchesPage(ctx, oid, limit, before)
	if err != nil {
		return MatchPage{}, err
	}
	return MatchPage{
		Matches:    list,
		Stats:      u.Stats,
		NextCursor: nextCursor,
		HasMore:    hasMore,
	}, nil
}

func buildMatchUpsertUpdate(oid bson.ObjectID, m model.Match, now time.Time) bson.M {
	setFields := bson.M{
		"playedAt":      m.PlayedAt,
		"mode":          m.Mode,
		"opponentLabel": m.OpponentLabel,
		"playerColor":   m.PlayerColor,
		"whiteName":     m.WhiteName,
		"blackName":     m.BlackName,
		"result":        m.Result,
		"resultReason":  m.ResultReason,
		"timeControl":   m.TimeControl,
		"movesCount":    m.MovesCount,
		"pgn":           m.PGN,
		"updatedAt":     now,
	}
	if m.Accuracy != nil {
		setFields["accuracy"] = m.Accuracy
	}

	return bson.M{
		"$set": setFields,
		"$setOnInsert": bson.M{
			"userId":        oid,
			"clientMatchId": m.ID,
			"createdAt":     now,
		},
	}
}

func buildSyncWriteModels(oid bson.ObjectID, matches []model.Match, now time.Time) []mongo.WriteModel {
	models := make([]mongo.WriteModel, 0, len(matches))
	for _, m := range matches {
		models = append(models, mongo.NewUpdateOneModel().
			SetFilter(bson.M{"userId": oid, "clientMatchId": m.ID}).
			SetUpdate(buildMatchUpsertUpdate(oid, m, now)).
			SetUpsert(true))
	}
	return models
}

func (s *MongoStore) upsertSingleDoc(ctx context.Context, oid bson.ObjectID, m model.Match) (model.Match, error) {
	update := buildMatchUpsertUpdate(oid, m, time.Now().UTC())

	var saved mongoMatchDoc
	err := s.matches.FindOneAndUpdate(
		ctx,
		bson.M{"userId": oid, "clientMatchId": m.ID},
		update,
		options.FindOneAndUpdate().SetUpsert(true).SetReturnDocument(options.After),
	).Decode(&saved)
	if err != nil {
		return model.Match{}, err
	}
	return saved.toModel(), nil
}

func (s *MongoStore) ensureUserExists(ctx context.Context, oid bson.ObjectID) error {
	count, err := s.users.CountDocuments(ctx, bson.M{"_id": oid}, options.Count().SetLimit(1))
	if err != nil {
		return err
	}
	if count == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *MongoStore) UpsertMatch(ctx context.Context, match model.Match) (model.Match, model.PlayerStats, error) {
	oid, err := bson.ObjectIDFromHex(match.UserID)
	if err != nil {
		return model.Match{}, model.PlayerStats{}, ErrNotFound
	}
	unlock := s.userLocks.lock(oid.Hex())
	defer unlock()

	if err := s.ensureUserExists(ctx, oid); err != nil {
		return model.Match{}, model.PlayerStats{}, err
	}
	saved, err := s.upsertSingleDoc(ctx, oid, match)
	if err != nil {
		return model.Match{}, model.PlayerStats{}, err
	}
	st, err := s.recomputeAndPersistStats(ctx, oid)
	return saved, st, err
}

func (s *MongoStore) SyncMatches(ctx context.Context, userID string, matches []model.Match) (MatchPage, error) {
	oid, err := bson.ObjectIDFromHex(userID)
	if err != nil {
		return MatchPage{}, ErrNotFound
	}
	unlock := s.userLocks.lock(oid.Hex())
	defer unlock()

	if err := s.ensureUserExists(ctx, oid); err != nil {
		return MatchPage{}, err
	}
	if len(matches) > 0 {
		models := buildSyncWriteModels(oid, matches, time.Now().UTC())
		if _, err := s.matches.BulkWrite(ctx, models); err != nil {
			return MatchPage{}, err
		}
	}
	st, err := s.recomputeAndPersistStats(ctx, oid)
	if err != nil {
		return MatchPage{}, err
	}
	list, nextCursor, hasMore, err := s.fetchMatchesPage(ctx, oid, 100, nil)
	if err != nil {
		return MatchPage{}, err
	}
	return MatchPage{
		Matches:    list,
		Stats:      st,
		NextCursor: nextCursor,
		HasMore:    hasMore,
	}, nil
}

func (s *MongoStore) UpdateMatchAccuracy(ctx context.Context, userID, matchID string, accuracy model.MatchAccuracy) (model.Match, model.PlayerStats, error) {
	oid, err := bson.ObjectIDFromHex(userID)
	if err != nil {
		return model.Match{}, model.PlayerStats{}, ErrNotFound
	}
	unlock := s.userLocks.lock(oid.Hex())
	defer unlock()

	var updated mongoMatchDoc
	err = s.matches.FindOneAndUpdate(
		ctx,
		bson.M{"userId": oid, "clientMatchId": matchID},
		bson.M{"$set": bson.M{"accuracy": accuracy, "updatedAt": time.Now().UTC()}},
		options.FindOneAndUpdate().SetReturnDocument(options.After),
	).Decode(&updated)
	if err != nil {
		if errors.Is(err, mongo.ErrNoDocuments) {
			return model.Match{}, model.PlayerStats{}, ErrNotFound
		}
		return model.Match{}, model.PlayerStats{}, err
	}
	st, err := s.recomputeAndPersistStats(ctx, oid)
	return updated.toModel(), st, err
}

func (s *MongoStore) DeleteMatch(ctx context.Context, userID, matchID string) (model.PlayerStats, error) {
	oid, err := bson.ObjectIDFromHex(userID)
	if err != nil {
		return model.PlayerStats{}, ErrNotFound
	}
	unlock := s.userLocks.lock(oid.Hex())
	defer unlock()

	res, err := s.matches.DeleteOne(ctx, bson.M{"userId": oid, "clientMatchId": matchID})
	if err != nil {
		return model.PlayerStats{}, err
	}
	if res.DeletedCount == 0 {
		return model.PlayerStats{}, ErrNotFound
	}
	return s.recomputeAndPersistStats(ctx, oid)
}

func (s *MongoStore) ClearMatches(ctx context.Context, userID string) (model.PlayerStats, error) {
	oid, err := bson.ObjectIDFromHex(userID)
	if err != nil {
		return model.PlayerStats{}, ErrNotFound
	}
	unlock := s.userLocks.lock(oid.Hex())
	defer unlock()

	if err := s.ensureUserExists(ctx, oid); err != nil {
		return model.PlayerStats{}, err
	}
	if _, err := s.matches.DeleteMany(ctx, bson.M{"userId": oid}); err != nil {
		return model.PlayerStats{}, err
	}
	return s.recomputeAndPersistStats(ctx, oid)
}
