import { Chess } from "chess.js";
import { beforeEach, describe, expect, it } from "vitest";
import {
  clearPersistedMatch,
  CURRENT_MATCH_STORAGE_KEY,
  loadPersistedMatch,
  savePersistedMatch,
} from "./matchPersistence";
import { DEFAULT_CONFIG } from "./types";

describe("matchPersistence", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("saves and restores a local/bot match including PGN and clock", () => {
    const game = new Chess();
    game.move("e4");
    game.move("e5");

    savePersistedMatch({
      matchId: "m-123",
      pgn: game.pgn(),
      config: { ...DEFAULT_CONFIG, mode: "local" },
      setupOpen: false,
      matchStarted: true,
      playerColor: "b",
      flipped: true,
      resignedWinner: null,
      timeoutWinner: null,
      agreedDraw: false,
      clock: {
        enabled: true,
        whiteMs: 120_000,
        blackMs: 115_000,
        incrementMs: 2_000,
        activeColor: "w",
      },
    });

    const restored = loadPersistedMatch();
    expect(restored).not.toBeNull();
    expect(restored?.matchId).toBe("m-123");
    expect(restored?.game.history()).toEqual(["e4", "e5"]);
    expect(restored?.playerColor).toBe("b");
    expect(restored?.flipped).toBe(true);
    expect(restored?.clock).toEqual({
      enabled: true,
      whiteMs: 120_000,
      blackMs: 115_000,
      incrementMs: 2_000,
      activeColor: "w",
    });
  });

  it("ignores legacy savedAt fields on reload and preserves exact remaining times", () => {
    const game = new Chess();
    game.move("e4");

    localStorage.setItem(
      CURRENT_MATCH_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        matchId: "legacy-clock",
        pgn: game.pgn(),
        config: { ...DEFAULT_CONFIG, mode: "local" },
        setupOpen: false,
        matchStarted: true,
        playerColor: "w",
        flipped: false,
        resignedWinner: null,
        timeoutWinner: null,
        agreedDraw: false,
        clock: {
          enabled: true,
          whiteMs: 175_000,
          blackMs: 180_000,
          incrementMs: 0,
          activeColor: "w",
          savedAt: Date.now() - 60_000,
        },
      }),
    );

    const restored = loadPersistedMatch();
    expect(restored?.clock).toEqual({
      enabled: true,
      whiteMs: 175_000,
      blackMs: 180_000,
      incrementMs: 0,
      activeColor: "b",
    });
    expect("savedAt" in (restored?.clock ?? {})).toBe(false);
  });

  it("clears persisted match when saving online mode", () => {
    savePersistedMatch({
      matchId: "m-1",
      pgn: "",
      config: DEFAULT_CONFIG,
      setupOpen: true,
      matchStarted: false,
      playerColor: "w",
      flipped: false,
      resignedWinner: null,
      timeoutWinner: null,
      agreedDraw: false,
      clock: {
        enabled: false,
        whiteMs: 0,
        blackMs: 0,
        incrementMs: 0,
        activeColor: null,
      },
    });
    expect(localStorage.getItem(CURRENT_MATCH_STORAGE_KEY)).not.toBeNull();

    savePersistedMatch({
      matchId: "m-online",
      pgn: "",
      config: { ...DEFAULT_CONFIG, mode: "online" },
      setupOpen: false,
      matchStarted: true,
      playerColor: "w",
      flipped: false,
      resignedWinner: null,
      timeoutWinner: null,
      agreedDraw: false,
      clock: {
        enabled: false,
        whiteMs: 0,
        blackMs: 0,
        incrementMs: 0,
        activeColor: null,
      },
    });
    expect(localStorage.getItem(CURRENT_MATCH_STORAGE_KEY)).toBeNull();
  });

  it("returns null on corrupt JSON or wrong version", () => {
    localStorage.setItem(CURRENT_MATCH_STORAGE_KEY, "{not valid json");
    expect(loadPersistedMatch()).toBeNull();

    localStorage.setItem(CURRENT_MATCH_STORAGE_KEY, JSON.stringify({ version: 2, matchId: "x" }));
    expect(loadPersistedMatch()).toBeNull();

    clearPersistedMatch();
    expect(localStorage.getItem(CURRENT_MATCH_STORAGE_KEY)).toBeNull();
  });
});
