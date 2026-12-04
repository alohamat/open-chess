import type { Color } from "chess.js";

export const MATCH_HISTORY_STORAGE_KEY = "open-chess:match-history";
const MAX_SAVED_MATCHES = 100;

export type SavedMatchMode = "local" | "bot" | "online";

export interface SavedMatchAccuracy {
  white: number | null;
  black: number | null;
}

export interface SavedMatch {
  id: string;
  playedAt: string;
  mode: SavedMatchMode;
  opponentLabel: string;
  playerColor: Color;
  whiteName: string;
  blackName: string;
  result: "1-0" | "0-1" | "1/2-1/2";
  resultReason: string;
  timeControl: string;
  movesCount: number;
  accuracy?: SavedMatchAccuracy | null;
  pgn: string;
}

export interface PlayerStats {
  totalGames: number;
  ratedGames: number;
  wins: number;
  draws: number;
  losses: number;
  winRate: number;
  averageAccuracy: number | null;
  reviewedGames: number;
}

function roundOneDecimal(value: number): number {
  return Math.round(value * 10) / 10;
}

export function computePlayerStats(matches: SavedMatch[]): PlayerStats {
  let ratedGames = 0;
  let wins = 0;
  let draws = 0;
  let losses = 0;
  let reviewedGames = 0;
  let accuracySum = 0;

  for (const m of matches) {
    if (m.mode !== "bot" && m.mode !== "online") {
      continue;
    }

    ratedGames += 1;
    if (m.result === "1/2-1/2") {
      draws += 1;
    } else if (
      (m.result === "1-0" && m.playerColor === "w") ||
      (m.result === "0-1" && m.playerColor === "b")
    ) {
      wins += 1;
    } else {
      losses += 1;
    }

    if (m.accuracy != null) {
      const playerAcc = m.playerColor === "w" ? m.accuracy.white : m.accuracy.black;
      if (typeof playerAcc === "number" && Number.isFinite(playerAcc)) {
        reviewedGames += 1;
        accuracySum += playerAcc;
      }
    }
  }

  return {
    totalGames: matches.length,
    ratedGames,
    wins,
    draws,
    losses,
    winRate: ratedGames > 0 ? roundOneDecimal((wins / ratedGames) * 100) : 0,
    averageAccuracy:
      reviewedGames > 0 ? roundOneDecimal(accuracySum / reviewedGames) : null,
    reviewedGames,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isValidSavedMatch(value: unknown): value is SavedMatch {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === "string" &&
    typeof value.playedAt === "string" &&
    (value.mode === "local" || value.mode === "bot" || value.mode === "online") &&
    typeof value.opponentLabel === "string" &&
    (value.playerColor === "w" || value.playerColor === "b") &&
    typeof value.whiteName === "string" &&
    typeof value.blackName === "string" &&
    (value.result === "1-0" || value.result === "0-1" || value.result === "1/2-1/2") &&
    typeof value.resultReason === "string" &&
    typeof value.timeControl === "string" &&
    typeof value.movesCount === "number" &&
    typeof value.pgn === "string"
  );
}

export function readMatchHistory(): SavedMatch[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(MATCH_HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isValidSavedMatch);
  } catch {
    return [];
  }
}

function writeMatchHistory(matches: SavedMatch[]): SavedMatch[] {
  const capped = matches.slice(0, MAX_SAVED_MATCHES);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(MATCH_HISTORY_STORAGE_KEY, JSON.stringify(capped));
    } catch {
      // Ignore storage quota errors cleanly.
    }
  }
  return capped;
}

export function replaceMatchHistory(matches: SavedMatch[]): SavedMatch[] {
  return writeMatchHistory(matches.filter(isValidSavedMatch));
}

export function saveMatchToHistory(match: SavedMatch): SavedMatch[] {
  const existing = readMatchHistory().filter((item) => item.id !== match.id);
  return writeMatchHistory([match, ...existing]);
}

export function updateMatchAccuracy(
  id: string,
  accuracy: SavedMatchAccuracy,
): SavedMatch[] {
  const existing = readMatchHistory();
  let changed = false;
  const next = existing.map((item) => {
    if (item.id !== id) return item;
    changed = true;
    return { ...item, accuracy };
  });
  return changed ? writeMatchHistory(next) : existing;
}

export function deleteMatchFromHistory(id: string): SavedMatch[] {
  const next = readMatchHistory().filter((item) => item.id !== id);
  return writeMatchHistory(next);
}

export function clearMatchHistory(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(MATCH_HISTORY_STORAGE_KEY);
  } catch {
    // Ignore storage errors cleanly.
  }
}
