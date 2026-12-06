package store

import (
	"strings"
	"testing"
	"time"

	"github.com/alohamat/open-chess/backend/internal/model"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
)

func TestBuildStatsAggregationPipeline_ExcludesPGNAndMatchesStages(t *testing.T) {
	oid := bson.NewObjectID()
	pipeline := buildStatsAggregationPipeline(oid)

	if len(pipeline) != 3 {
		t.Fatalf("expected 3 aggregation stages ($match, $project, $group), got %d", len(pipeline))
	}

	stageNames := []string{pipeline[0][0].Key, pipeline[1][0].Key, pipeline[2][0].Key}
	expected := []string{"$match", "$project", "$group"}
	for i, want := range expected {
		if stageNames[i] != want {
			t.Fatalf("stage %d: expected %s, got %s", i, want, stageNames[i])
		}
	}

	raw, err := bson.MarshalExtJSON(bson.D{{Key: "pipeline", Value: pipeline}}, true, false)
	if err != nil {
		t.Fatalf("marshal pipeline: %v", err)
	}
	jsonStr := string(raw)
	if strings.Contains(jsonStr, `"$pgn"`) || strings.Contains(jsonStr, `"pgn"`) {
		t.Fatalf("stats aggregation pipeline must not read pgn field: %s", jsonStr)
	}
}

func TestBuildSyncWriteModels_UpsertAndAccuracyPreservation(t *testing.T) {
	oid := bson.NewObjectID()
	now := time.Date(2026, 12, 6, 12, 0, 0, 0, time.UTC)
	whiteAcc := 88.5

	matches := []model.Match{
		{
			ID:          "m-no-acc",
			Mode:        model.ModeBot,
			PlayerColor: "w",
			Result:      "1-0",
			PGN:         "1. e4 e5 1-0",
			Accuracy:    nil,
		},
		{
			ID:          "m-with-acc",
			Mode:        model.ModeOnline,
			PlayerColor: "b",
			Result:      "0-1",
			PGN:         "1. d4 d5 0-1",
			Accuracy:    &model.MatchAccuracy{White: &whiteAcc},
		},
	}

	models := buildSyncWriteModels(oid, matches, now)
	if len(models) != 2 {
		t.Fatalf("expected 2 write models, got %d", len(models))
	}

	for i, wm := range models {
		um, ok := wm.(*mongo.UpdateOneModel)
		if !ok {
			t.Fatalf("model %d: expected *mongo.UpdateOneModel, got %T", i, wm)
		}
		if um.Upsert == nil || !*um.Upsert {
			t.Fatalf("model %d: expected Upsert=true", i)
		}

		filter, ok := um.Filter.(bson.M)
		if !ok {
			t.Fatalf("model %d: expected bson.M filter, got %T", i, um.Filter)
		}
		if filter["userId"] != oid || filter["clientMatchId"] != matches[i].ID {
			t.Fatalf("model %d: unexpected filter %+v", i, filter)
		}

		update, ok := um.Update.(bson.M)
		if !ok {
			t.Fatalf("model %d: expected bson.M update, got %T", i, um.Update)
		}
		setFields, ok := update["$set"].(bson.M)
		if !ok {
			t.Fatalf("model %d: expected $set bson.M", i)
		}
		_, hasAcc := setFields["accuracy"]
		if i == 0 && hasAcc {
			t.Fatalf("model 0: expected accuracy omitted from $set when nil to preserve existing accuracy")
		}
		if i == 1 && !hasAcc {
			t.Fatalf("model 1: expected accuracy present in $set when non-nil")
		}
	}
}
