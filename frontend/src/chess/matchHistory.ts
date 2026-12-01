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
