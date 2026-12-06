import { beforeEach, describe, expect, it } from "vitest";
import {
  MATCH_HISTORY_STORAGE_KEY,
  PENDING_DELETIONS_STORAGE_KEY,
  addPendingMatchDeletion,
  applyPlayerStatsDelta,
  clearMatchHistory,
  clearPendingClearAllMatches,
  clearPendingMatchDeletions,
  computePlayerStats,
  deleteMatchFromHistory,
  markPendingClearAllMatches,
  readMatchHistory,
  readMatchHistoryOwner,
  readPendingMatchDeletions,
  removePendingMatchDeletion,
  replaceMatchHistory,
  saveMatchToHistory,
  updateMatchAccuracy,
  writeMatchHistoryOwner,
  type SavedMatch,
} from "./matchHistory";

function makeMatch(overrides?: Partial<SavedMatch>): SavedMatch {
  return {
    id: "match-1",
    playedAt: "2026-12-01T15:00:00.000Z",
    mode: "bot",
    opponentLabel: "Stockfish (1320 Elo)",
    playerColor: "w",
    whiteName: "Você",
    blackName: "Stockfish",
    result: "1-0",
    resultReason: "Xeque-mate",
    timeControl: "10+0",
    movesCount: 24,
    accuracy: null,
    pgn: '[Event "Partida open-chess"]\n\n1. e4 e5 1-0',
    ...overrides,
  };
}

describe("matchHistory", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("saves, reads, updates accuracy, deletes, and clears matches", () => {
    expect(readMatchHistory()).toEqual([]);

    saveMatchToHistory(makeMatch({ id: "m1" }));
    saveMatchToHistory(makeMatch({ id: "m2", result: "0-1" }));

    const list = readMatchHistory();
    expect(list.map((m) => m.id)).toEqual(["m2", "m1"]);

    updateMatchAccuracy("m1", { white: 88.5, black: 74.2 });
    const updated = readMatchHistory().find((m) => m.id === "m1");
    expect(updated?.accuracy).toEqual({ white: 88.5, black: 74.2 });

    deleteMatchFromHistory("m2");
    expect(readMatchHistory().map((m) => m.id)).toEqual(["m1"]);

    clearMatchHistory();
    expect(readMatchHistory()).toEqual([]);
  });

  it("handles corrupt localStorage gracefully", () => {
    window.localStorage.setItem(MATCH_HISTORY_STORAGE_KEY, "{not-valid-json");
    expect(readMatchHistory()).toEqual([]);

    window.localStorage.setItem(
      MATCH_HISTORY_STORAGE_KEY,
      JSON.stringify([{ invalid: true }, makeMatch({ id: "valid-1" })]),
    );
    expect(readMatchHistory().map((m) => m.id)).toEqual(["valid-1"]);
  });

  it("computes personal stats from bot and online matches while keeping totalGames across all modes", () => {
    const matches: SavedMatch[] = [
      makeMatch({
        id: "bot-w",
        mode: "bot",
        playerColor: "w",
        result: "1-0",
        accuracy: { white: 90, black: 70 },
      }),
      makeMatch({
        id: "online-l",
        mode: "online",
        playerColor: "b",
        result: "1-0",
        accuracy: { white: 94, black: 80.5 },
      }),
      makeMatch({
        id: "bot-d",
        mode: "bot",
        playerColor: "w",
        result: "1/2-1/2",
        accuracy: null,
      }),
      makeMatch({
        id: "local-game",
        mode: "local",
        playerColor: "w",
        result: "1-0",
        accuracy: { white: 15, black: 15 },
      }),
    ];

    replaceMatchHistory(matches);
    expect(readMatchHistory()).toHaveLength(4);

    const stats = computePlayerStats(matches);
    expect(stats).toEqual({
      totalGames: 4,
      ratedGames: 3,
      wins: 1,
      draws: 1,
      losses: 1,
      winRate: 33.3,
      averageAccuracy: 85.3,
      reviewedGames: 2,
    });
  });

  it("tracks pending deletion tombstones and history owner cleanly (#27)", () => {
    expect(readPendingMatchDeletions()).toEqual({ deletedIds: [], clearAll: false });
    expect(readMatchHistoryOwner()).toBeNull();

    addPendingMatchDeletion("m-1");
    addPendingMatchDeletion("m-1");
    addPendingMatchDeletion("m-2");
    expect(readPendingMatchDeletions()).toEqual({
      deletedIds: ["m-1", "m-2"],
      clearAll: false,
    });

    removePendingMatchDeletion("m-1");
    expect(readPendingMatchDeletions()).toEqual({
      deletedIds: ["m-2"],
      clearAll: false,
    });

    markPendingClearAllMatches();
    expect(readPendingMatchDeletions()).toEqual({
      deletedIds: [],
      clearAll: true,
    });

    clearPendingClearAllMatches();
    expect(window.localStorage.getItem(PENDING_DELETIONS_STORAGE_KEY)).toBeNull();

    window.localStorage.setItem(PENDING_DELETIONS_STORAGE_KEY, "{broken");
    expect(readPendingMatchDeletions()).toEqual({ deletedIds: [], clearAll: false });
    clearPendingMatchDeletions();

    writeMatchHistoryOwner("user-42");
    expect(readMatchHistoryOwner()).toBe("user-42");
    writeMatchHistoryOwner(null);
    expect(readMatchHistoryOwner()).toBeNull();
  });

  it("applies incremental stats deltas accurately for add, accuracy update, and delete (#27)", () => {
    const base = {
      totalGames: 150,
      ratedGames: 140,
      wins: 70,
      draws: 20,
      losses: 50,
      winRate: 50,
      averageAccuracy: 80,
      reviewedGames: 10,
    };

    const mNew = makeMatch({
      id: "m-151",
      mode: "bot",
      playerColor: "w",
      result: "1-0",
      accuracy: null,
    });
    const afterAdd = applyPlayerStatsDelta(base, null, mNew);
    expect(afterAdd.totalGames).toBe(151);
    expect(afterAdd.ratedGames).toBe(141);
    expect(afterAdd.wins).toBe(71);
    expect(afterAdd.reviewedGames).toBe(10);
    expect(afterAdd.averageAccuracy).toBe(80);

    const mReviewed = { ...mNew, accuracy: { white: 91, black: 70 } };
    const afterReview = applyPlayerStatsDelta(afterAdd, mNew, mReviewed);
    expect(afterReview.totalGames).toBe(151);
    expect(afterReview.reviewedGames).toBe(11);
    expect(afterReview.averageAccuracy).toBe(81);

    const afterDelete = applyPlayerStatsDelta(afterReview, mReviewed, null);
    expect(afterDelete).toEqual(base);
  });
});
