package store

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/alohamat/open-chess/backend/internal/model"
	"github.com/alohamat/open-chess/backend/internal/stats"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"
)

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

type MongoStore struct {
	client  *mongo.Client
	db      *mongo.Database
	users   *mongo.Collection
	matches *mongo.Collection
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
		client:  client,
		db:      db,
		users:   db.Collection("users"),
		matches: db.Collection("matches"),
	}
	if err := s.ensureIndexes(ctx); err != nil {
		_ = client.Disconnect(ctx)
		return nil, err
	}
	return s, nil
}

func (s *MongoStore) ensureIndexes(ctx context.Context) error {
	_, err := s.users.Indexes().CreateOne(ctx, mongo.IndexModel{
		Keys:    bson.D{{Key: "usernameLower", Value: 1}},
		Options: options.Index().SetUnique(true),
	})
	if err != nil {
		return err
	}

	_, err = s.matches.Indexes().CreateMany(ctx, []mongo.IndexModel{
		{
			Keys:    bson.D{{Key: "userId", Value: 1}, {Key: "clientMatchId", Value: 1}},
			Options: options.Index().SetUnique(true),
		},
		{
			Keys: bson.D{{Key: "userId", Value: 1}, {Key: "playedAt", Value: -1}},
		},
	})
	return err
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

func (s *MongoStore) fetchMatches(ctx context.Context, oid bson.ObjectID, limit int) ([]model.Match, error) {
	opts := options.Find().SetSort(bson.D{{Key: "playedAt", Value: -1}, {Key: "_id", Value: -1}})
	if limit > 0 {
		opts.SetLimit(int64(limit))
	}
	cur, err := s.matches.Find(ctx, bson.M{"userId": oid}, opts)
	if err != nil {
		return nil, err
	}
	defer cur.Close(ctx)

	var docs []mongoMatchDoc
	if err := cur.All(ctx, &docs); err != nil {
		return nil, err
	}
	out := make([]model.Match, 0, len(docs))
	for _, d := range docs {
		out = append(out, d.toModel())
	}
	return out, nil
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

func (s *MongoStore) ListMatches(ctx context.Context, userID string, limit int) ([]model.Match, model.PlayerStats, error) {
	u, err := s.GetUserByID(ctx, userID)
	if err != nil {
		return nil, model.PlayerStats{}, err
	}
	oid, _ := bson.ObjectIDFromHex(userID)
	list, err := s.fetchMatches(ctx, oid, limit)
	if err != nil {
		return nil, model.PlayerStats{}, err
	}
	return list, u.Stats, nil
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

func (s *MongoStore) SyncMatches(ctx context.Context, userID string, matches []model.Match) ([]model.Match, model.PlayerStats, error) {
	oid, err := bson.ObjectIDFromHex(userID)
	if err != nil {
		return nil, model.PlayerStats{}, ErrNotFound
	}
	if err := s.ensureUserExists(ctx, oid); err != nil {
		return nil, model.PlayerStats{}, err
	}
	if len(matches) > 0 {
		models := buildSyncWriteModels(oid, matches, time.Now().UTC())
		if _, err := s.matches.BulkWrite(ctx, models); err != nil {
			return nil, model.PlayerStats{}, err
		}
	}
	st, err := s.recomputeAndPersistStats(ctx, oid)
	if err != nil {
		return nil, model.PlayerStats{}, err
	}
	list, err := s.fetchMatches(ctx, oid, 100)
	return list, st, err
}

func (s *MongoStore) UpdateMatchAccuracy(ctx context.Context, userID, matchID string, accuracy model.MatchAccuracy) (model.Match, model.PlayerStats, error) {
	oid, err := bson.ObjectIDFromHex(userID)
	if err != nil {
		return model.Match{}, model.PlayerStats{}, ErrNotFound
	}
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
	if err := s.ensureUserExists(ctx, oid); err != nil {
		return model.PlayerStats{}, err
	}
	if _, err := s.matches.DeleteMany(ctx, bson.M{"userId": oid}); err != nil {
		return model.PlayerStats{}, err
	}
	return s.recomputeAndPersistStats(ctx, oid)
}
