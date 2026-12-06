import { Chess, type Color } from "chess.js";
import type { MatchConfig } from "./types";

export const CURRENT_MATCH_STORAGE_KEY = "open-chess:current-match";

/**
 * Snapshot of the match clock saved alongside in-progress local/bot games.
 *
 * Reload behavior: local/bot clocks pause while the browser tab is closed or
 * reloaded; restoring a persisted match resumes ticking from the exact saved
 * `whiteMs`/`blackMs` without deducting wall-clock time spent away.
 */
export interface PersistedClock {
  enabled: boolean;
  whiteMs: number;
  blackMs: number;
  incrementMs: number;
  activeColor: Color | null;
}

export interface PersistedMatchPayload {
  version: 1;
  matchId: string;
  pgn: string;
  config: MatchConfig;
  setupOpen: boolean;
  matchStarted: boolean;
  playerColor: Color;
  flipped: boolean;
  resignedWinner: Color | null;
  timeoutWinner: Color | null;
  agreedDraw: boolean;
  clock: PersistedClock;
}

export interface RestoredMatch {
  game: Chess;
  matchId: string;
  config: MatchConfig;
  setupOpen: boolean;
  matchStarted: boolean;
  playerColor: Color;
  flipped: boolean;
  resignedWinner: Color | null;
  timeoutWinner: Color | null;
  agreedDraw: boolean;
  clock: PersistedClock;
}

export function loadPersistedMatch(): RestoredMatch | null {
  try {
    const raw = localStorage.getItem(CURRENT_MATCH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedMatchPayload>;
    if (
      parsed.version !== 1 ||
      typeof parsed.matchId !== "string" ||
      typeof parsed.pgn !== "string" ||
      !parsed.config ||
      parsed.config.mode === "online"
    ) {
      return null;
    }
    const game = new Chess();
    if (parsed.pgn.trim().length > 0) {
      game.loadPgn(parsed.pgn);
    }
    const isEnded =
      parsed.resignedWinner === "w" ||
      parsed.resignedWinner === "b" ||
      parsed.timeoutWinner === "w" ||
      parsed.timeoutWinner === "b" ||
      Boolean(parsed.agreedDraw) ||
      game.isGameOver();
    const rawClock = parsed.clock;
    const clockEnabled = Boolean(rawClock?.enabled);
    const activeColor: Color | null =
      !clockEnabled || isEnded || !parsed.matchStarted
        ? null
        : rawClock?.activeColor === "w" || rawClock?.activeColor === "b"
          ? game.turn()
          : null;

    return {
      game,
      matchId: parsed.matchId,
      config: parsed.config,
      setupOpen: Boolean(parsed.setupOpen),
      matchStarted: Boolean(parsed.matchStarted),
      playerColor: parsed.playerColor === "b" ? "b" : "w",
      flipped: Boolean(parsed.flipped),
      resignedWinner:
        parsed.resignedWinner === "w" || parsed.resignedWinner === "b"
          ? parsed.resignedWinner
          : null,
      timeoutWinner:
        parsed.timeoutWinner === "w" || parsed.timeoutWinner === "b"
          ? parsed.timeoutWinner
          : null,
      agreedDraw: Boolean(parsed.agreedDraw),
      clock: {
        enabled: clockEnabled,
        whiteMs:
          clockEnabled && typeof rawClock?.whiteMs === "number" && Number.isFinite(rawClock.whiteMs)
            ? Math.max(0, rawClock.whiteMs)
            : 0,
        blackMs:
          clockEnabled && typeof rawClock?.blackMs === "number" && Number.isFinite(rawClock.blackMs)
            ? Math.max(0, rawClock.blackMs)
            : 0,
        incrementMs:
          clockEnabled &&
          typeof rawClock?.incrementMs === "number" &&
          Number.isFinite(rawClock.incrementMs)
            ? Math.max(0, rawClock.incrementMs)
            : 0,
        activeColor,
      },
    };
  } catch {
    return null;
  }
}

export function savePersistedMatch(data: Omit<PersistedMatchPayload, "version">): void {
  try {
    if (data.config.mode === "online") {
      localStorage.removeItem(CURRENT_MATCH_STORAGE_KEY);
      return;
    }
    const payload: PersistedMatchPayload = {
      version: 1,
      ...data,
    };
    localStorage.setItem(CURRENT_MATCH_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Storage unavailable
  }
}

export function clearPersistedMatch(): void {
  try {
    localStorage.removeItem(CURRENT_MATCH_STORAGE_KEY);
  } catch {
    // Storage unavailable
  }
}
