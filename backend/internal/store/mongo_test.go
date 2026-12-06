package store

import (
	"strings"
	"sync"
	"sync/atomic"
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

func TestKeyedMutex_SerializesSameKeyAndReleasesEntries(t *testing.T) {
	km := newKeyedMutex()
	var active atomic.Int32
	var maxConcurrent atomic.Int32

	var wg sync.WaitGroup
	for range 20 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			unlock := km.lock("same-user")
			defer unlock()
			cur := active.Add(1)
			for {
				prev := maxConcurrent.Load()
				if cur <= prev || maxConcurrent.CompareAndSwap(prev, cur) {
					break
				}
			}
			time.Sleep(time.Millisecond)
			active.Add(-1)
		}()
	}
	wg.Wait()

	if maxConcurrent.Load() != 1 {
		t.Fatalf("expected keyedMutex to serialize same-key callers (maxConcurrent=1), got %d", maxConcurrent.Load())
	}

	km.mu.Lock()
	remaining := len(km.locks)
	km.mu.Unlock()
	if remaining != 0 {
		t.Fatalf("expected keyedMutex map to clean up after all unlocks, got %d entries", remaining)
	}
}

func TestBuildMatchesPaginationFilter(t *testing.T) {
	oid := bson.NewObjectID()
	ts := time.Date(2026, 12, 6, 12, 0, 0, 0, time.UTC)

	noCursor := buildMatchesPaginationFilter(oid, nil)
	if len(noCursor) != 1 || noCursor["userId"] != oid {
		t.Fatalf("unexpected filter without cursor: %+v", noCursor)
	}

	withFullCursor := buildMatchesPaginationFilter(oid, &model.MatchCursor{PlayedAt: ts, ID: "match-42"})
	orClauses, ok := withFullCursor["$or"].(bson.A)
	if !ok || len(orClauses) != 2 {
		t.Fatalf("expected $or with 2 clauses for full cursor, got %+v", withFullCursor)
	}

	withTimestampOnly := buildMatchesPaginationFilter(oid, &model.MatchCursor{PlayedAt: ts})
	if _, ok := withTimestampOnly["playedAt"]; !ok {
		t.Fatalf("expected playedAt $lt filter for timestamp-only cursor, got %+v", withTimestampOnly)
	}
}
