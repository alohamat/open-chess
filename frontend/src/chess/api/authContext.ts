import { createContext, useCallback, useContext, useMemo, useState } from "react";
import {
  clearMatchHistory,
  computePlayerStats,
  deleteMatchFromHistory,
  readMatchHistory,
  saveMatchToHistory,
  updateMatchAccuracy,
  type PlayerStats,
  type SavedMatch,
  type SavedMatchAccuracy,
} from "../matchHistory";
import {
  AUTH_SESSION_STORAGE_KEY,
  type AccountActionResult,
  type AuthSession,
  type AuthUser,
  type StoredAuthSession,
  type SyncStatus,
} from "./types";

export interface AuthContextValue {
  user: AuthUser | null;
  token: string | null;
  matches: SavedMatch[];
  stats: PlayerStats;
  syncStatus: SyncStatus;
  authError: string | null;
  isAuthenticating: boolean;
  hasMoreMatches: boolean;
  isLoadingMoreMatches: boolean;
  clearAuthError: () => void;
  login: (username: string, password: string) => Promise<boolean>;
  register: (username: string, password: string) => Promise<boolean>;
  logout: () => void;
  syncNow: () => Promise<void>;
  loadMoreMatches: () => Promise<void>;
  changePassword: (
    currentPassword: string,
    newPassword: string,
  ) => Promise<AccountActionResult>;
  deleteAccount: (password: string) => Promise<AccountActionResult>;
  recordMatch: (match: SavedMatch) => void;
  recordMatchAccuracy: (id: string, accuracy: SavedMatchAccuracy) => void;
  removeMatch: (id: string) => void;
  clearAllMatches: () => void;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function readStoredSession(): AuthSession | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(AUTH_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AuthSession> | null;
    if (
      parsed &&
      parsed.user &&
      typeof parsed.user.id === "string" &&
      typeof parsed.user.username === "string"
    ) {
      const token = typeof parsed.token === "string" ? parsed.token : "";
      return { token, user: parsed.user };
    }
    return null;
  } catch {
    return null;
  }
}

export function writeStoredSession(session: AuthSession | null): void {
  if (typeof window === "undefined") return;
  try {
    if (!session) {
      window.localStorage.removeItem(AUTH_SESSION_STORAGE_KEY);
    } else {
      // Never persist JWT access tokens in localStorage; keep only user metadata
      // for offline fallback while HttpOnly refresh cookies maintain the session.
      const stored: StoredAuthSession = { user: session.user };
      window.localStorage.setItem(AUTH_SESSION_STORAGE_KEY, JSON.stringify(stored));
    }
  } catch {
    // Ignore storage errors cleanly.
  }
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  const [fallbackMatches, setFallbackMatches] = useState<SavedMatch[]>(() =>
    ctx ? [] : readMatchHistory(),
  );

  const fallbackStats = useMemo(
    () => computePlayerStats(fallbackMatches),
    [fallbackMatches],
  );

  const recordMatch = useCallback((match: SavedMatch) => {
    setFallbackMatches(saveMatchToHistory(match));
  }, []);

  const recordMatchAccuracy = useCallback((id: string, accuracy: SavedMatchAccuracy) => {
    setFallbackMatches(updateMatchAccuracy(id, accuracy));
  }, []);

  const removeMatch = useCallback((id: string) => {
    setFallbackMatches(deleteMatchFromHistory(id));
  }, []);

  const clearAllMatches = useCallback(() => {
    clearMatchHistory();
    setFallbackMatches([]);
  }, []);

  const fallbackValue = useMemo<AuthContextValue>(
    () => ({
      user: null,
      token: null,
      matches: fallbackMatches,
      stats: fallbackStats,
      syncStatus: "idle",
      authError: null,
      isAuthenticating: false,
      hasMoreMatches: false,
      isLoadingMoreMatches: false,
      clearAuthError: () => {},
      login: async () => false,
      register: async () => false,
      logout: () => {},
      syncNow: async () => {},
      loadMoreMatches: async () => {},
      changePassword: async () => ({
        ok: false,
        error: "Entre na sua conta para alterar a senha.",
      }),
      deleteAccount: async () => ({
        ok: false,
        error: "Entre na sua conta para excluir a conta.",
      }),
      recordMatch,
      recordMatchAccuracy,
      removeMatch,
      clearAllMatches,
    }),
    [
      clearAllMatches,
      fallbackMatches,
      fallbackStats,
      recordMatch,
      recordMatchAccuracy,
      removeMatch,
    ],
  );

  return ctx ?? fallbackValue;
}
