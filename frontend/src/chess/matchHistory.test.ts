import { beforeEach, describe, expect, it } from "vitest";
import {
  MATCH_HISTORY_STORAGE_KEY,
  clearMatchHistory,
  computePlayerStats,
  deleteMatchFromHistory,
  readMatchHistory,
  replaceMatchHistory,
  saveMatchToHistory,
  updateMatchAccuracy,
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
});
