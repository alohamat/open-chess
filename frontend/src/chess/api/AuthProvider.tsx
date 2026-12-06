import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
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
  type PlayerStats,
  type SavedMatch,
  type SavedMatchAccuracy,
} from "../matchHistory";
import {
  AuthContext,
  readStoredSession,
  writeStoredSession,
  type AuthContextValue,
} from "./authContext";
import { ApiHttpError, defaultApiClient, type ApiClient } from "./client";
import type { AuthSession, SyncStatus } from "./types";

export interface AuthProviderProps {
  children: ReactNode;
  apiClient?: ApiClient;
}

export function AuthProvider({
  children,
  apiClient = defaultApiClient,
}: AuthProviderProps) {
  const [session, setSession] = useState<AuthSession | null>(() => readStoredSession());
  const [matches, setMatches] = useState<SavedMatch[]>(() => readMatchHistory());
  const [remoteStats, setRemoteStats] = useState<PlayerStats | null>(
    () => readStoredSession()?.user.stats ?? null,
  );
  const [syncStatus, setSyncStatus] = useState<SyncStatus>(() =>
    readStoredSession() ? "syncing" : "idle",
  );
  const [authError, setAuthError] = useState<string | null>(null);
  const [isAuthenticating, setIsAuthenticating] = useState(false);

  const sessionRef = useRef<AuthSession | null>(session);
  const pendingMatchOpsRef = useRef<Map<string, Promise<boolean>>>(new Map());
  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  const enqueueMatchOp = useCallback(
    (matchId: string, task: (prevOk: boolean) => Promise<boolean>) => {
      const prev = pendingMatchOpsRef.current.get(matchId);
      const next = prev ? prev.then(task, () => task(false)) : task(true);
      pendingMatchOpsRef.current.set(matchId, next);
      void next.finally(() => {
        if (pendingMatchOpsRef.current.get(matchId) === next) {
          pendingMatchOpsRef.current.delete(matchId);
        }
      });
    },
    [],
  );

  const persistSessionUpdate = useCallback(
    (nextSession: AuthSession | null, nextStats?: PlayerStats | null) => {
      if (!nextSession) {
        sessionRef.current = null;
        setSession(null);
        setRemoteStats(null);
        writeStoredSession(null);
        return;
      }
      const updatedSession: AuthSession = nextStats
        ? {
            ...nextSession,
            user: { ...nextSession.user, stats: nextStats },
          }
        : nextSession;
      sessionRef.current = updatedSession;
      setSession(updatedSession);
      setRemoteStats(updatedSession.user.stats);
      writeStoredSession(updatedSession);
    },
    [],
  );

  const handleApiFailure = useCallback(
    (err: unknown) => {
      if (err instanceof ApiHttpError) {
        if (err.status === 401) {
          persistSessionUpdate(null);
          setSyncStatus("idle");
          setAuthError("Sua sessão expirou. Entre novamente para sincronizar.");
          return;
        }
        if (err.status >= 400 && err.status < 500) {
          setSyncStatus("idle");
          setAuthError(err.message);
          return;
        }
      }
      setSyncStatus("offline");
    },
    [persistSessionUpdate],
  );

  const runSyncForSession = useCallback(
    async (activeSession: AuthSession) => {
      setSyncStatus("syncing");
      try {
        const pending = readPendingMatchDeletions();
        if (pending.clearAll) {
          await apiClient.clearMatches(activeSession.token);
          if (sessionRef.current?.token !== activeSession.token) return;
          clearPendingClearAllMatches();
        }

        const remainingDeletes = readPendingMatchDeletions().deletedIds;
        for (const deletedId of remainingDeletes) {
          if (sessionRef.current?.token !== activeSession.token) return;
          try {
            await apiClient.deleteMatch(activeSession.token, deletedId);
          } catch (err) {
            if (!(err instanceof ApiHttpError && err.status === 404)) {
              throw err;
            }
          }
          if (sessionRef.current?.token !== activeSession.token) return;
          removePendingMatchDeletion(deletedId);
        }

        if (sessionRef.current?.token !== activeSession.token) return;
        const localMatches = readMatchHistory();
        const synced = await apiClient.syncMatches(activeSession.token, localMatches);
        if (sessionRef.current?.token !== activeSession.token) return;
        writeMatchHistoryOwner(activeSession.user.id);
        const stored = replaceMatchHistory(synced.matches);
        setMatches(stored);
        persistSessionUpdate(activeSession, synced.stats);
        setAuthError(null);
        setSyncStatus("synced");
      } catch (err) {
        if (sessionRef.current?.token === activeSession.token) {
          handleApiFailure(err);
        }
      }
    },
    [apiClient, handleApiFailure, persistSessionUpdate],
  );

  const initialHydratedRef = useRef(false);
  useEffect(() => {
    if (initialHydratedRef.current) return;
    initialHydratedRef.current = true;
    const initialSession = sessionRef.current;
    if (!initialSession) return;
    void runSyncForSession(initialSession);
  }, [runSyncForSession]);

  const authenticate = useCallback(
    async (mode: "login" | "register", username: string, password: string) => {
      setIsAuthenticating(true);
      setAuthError(null);
      try {
        const nextSession =
          mode === "login"
            ? await apiClient.login(username, password)
            : await apiClient.register(username, password);
        const previousOwner = readMatchHistoryOwner();
        if (previousOwner && previousOwner !== nextSession.user.id) {
          clearMatchHistory();
          clearPendingMatchDeletions();
          setMatches([]);
        }
        writeMatchHistoryOwner(nextSession.user.id);
        persistSessionUpdate(nextSession, nextSession.user.stats);
        await runSyncForSession(nextSession);
        return true;
      } catch (err) {
        if (err instanceof ApiHttpError) {
          setAuthError(err.message);
        } else if (
          err instanceof Error &&
          (err.name === "TimeoutError" || err.name === "AbortError")
        ) {
          setAuthError(
            "Tempo limite excedido ao conectar ao servidor. Tente novamente.",
          );
        } else {
          setAuthError(
            "Não foi possível conectar ao servidor Go. Verifique se o backend está em execução.",
          );
        }
        return false;
      } finally {
        setIsAuthenticating(false);
      }
    },
    [apiClient, persistSessionUpdate, runSyncForSession],
  );

  const login = useCallback(
    (username: string, password: string) => authenticate("login", username, password),
    [authenticate],
  );

  const register = useCallback(
    (username: string, password: string) =>
      authenticate("register", username, password),
    [authenticate],
  );

  const logout = useCallback(() => {
    pendingMatchOpsRef.current.clear();
    clearMatchHistory();
    clearPendingMatchDeletions();
    writeMatchHistoryOwner(null);
    setMatches([]);
    persistSessionUpdate(null);
    setAuthError(null);
    setSyncStatus("idle");
  }, [persistSessionUpdate]);

  const syncNow = useCallback(async () => {
    const active = sessionRef.current;
    if (!active) return;
    await runSyncForSession(active);
  }, [runSyncForSession]);

  const recordMatch = useCallback(
    (match: SavedMatch) => {
      removePendingMatchDeletion(match.id);
      const previousMatches = readMatchHistory();
      const previousMatch = previousMatches.find((item) => item.id === match.id) ?? null;
      const nextLocal = saveMatchToHistory(match);
      setMatches(nextLocal);
      const active = sessionRef.current;
      if (!active) return;

      writeMatchHistoryOwner(active.user.id);
      setRemoteStats((prev) =>
        !prev || prev.totalGames <= previousMatches.length
          ? computePlayerStats(nextLocal)
          : applyPlayerStatsDelta(prev, previousMatch, match),
      );
      setSyncStatus("syncing");
      enqueueMatchOp(match.id, async () => {
        if (sessionRef.current?.token !== active.token) return false;
        try {
          const res = await apiClient.createMatch(active.token, match);
          if (sessionRef.current?.token !== active.token) return false;
          persistSessionUpdate(sessionRef.current, res.stats);
          setAuthError(null);
          setSyncStatus("synced");
          return true;
        } catch (err) {
          if (sessionRef.current?.token === active.token) {
            handleApiFailure(err);
          }
          return false;
        }
      });
    },
    [apiClient, enqueueMatchOp, handleApiFailure, persistSessionUpdate],
  );

  const recordMatchAccuracy = useCallback(
    (id: string, accuracy: SavedMatchAccuracy) => {
      const previousMatches = readMatchHistory();
      const previousMatch = previousMatches.find((item) => item.id === id) ?? null;
      const nextLocal = updateMatchAccuracy(id, accuracy);
      setMatches(nextLocal);
      const active = sessionRef.current;
      if (!active) return;

      const updatedMatch = previousMatch ? { ...previousMatch, accuracy } : null;
      setRemoteStats((prev) =>
        !prev || prev.totalGames <= previousMatches.length
          ? computePlayerStats(nextLocal)
          : previousMatch && updatedMatch
            ? applyPlayerStatsDelta(prev, previousMatch, updatedMatch)
            : prev,
      );
      setSyncStatus("syncing");
      enqueueMatchOp(id, async (prevOk) => {
        if (!prevOk || sessionRef.current?.token !== active.token) return false;
        try {
          const res = await apiClient.updateMatchAccuracy(active.token, id, accuracy);
          if (sessionRef.current?.token !== active.token) return false;
          persistSessionUpdate(sessionRef.current, res.stats);
          setAuthError(null);
          setSyncStatus("synced");
          return true;
        } catch (err) {
          if (sessionRef.current?.token === active.token) {
            handleApiFailure(err);
          }
          return false;
        }
      });
    },
    [apiClient, enqueueMatchOp, handleApiFailure, persistSessionUpdate],
  );

  const removeMatch = useCallback(
    (id: string) => {
      const previousMatches = readMatchHistory();
      const previousMatch = previousMatches.find((item) => item.id === id) ?? null;
      const nextLocal = deleteMatchFromHistory(id);
      setMatches(nextLocal);
      const active = sessionRef.current;
      if (!active) return;

      addPendingMatchDeletion(id);
      setRemoteStats((prev) =>
        !prev || prev.totalGames <= previousMatches.length
          ? computePlayerStats(nextLocal)
          : previousMatch
            ? applyPlayerStatsDelta(prev, previousMatch, null)
            : prev,
      );
      setSyncStatus("syncing");
      enqueueMatchOp(id, async () => {
        if (sessionRef.current?.token !== active.token) return false;
        try {
          const res = await apiClient.deleteMatch(active.token, id);
          if (sessionRef.current?.token !== active.token) return false;
          removePendingMatchDeletion(id);
          persistSessionUpdate(sessionRef.current, res.stats);
          setAuthError(null);
          setSyncStatus("synced");
          return true;
        } catch (err) {
          if (sessionRef.current?.token !== active.token) return false;
          if (err instanceof ApiHttpError && err.status === 404) {
            removePendingMatchDeletion(id);
            setSyncStatus("synced");
            return true;
          }
          handleApiFailure(err);
          return false;
        }
      });
    },
    [apiClient, enqueueMatchOp, handleApiFailure, persistSessionUpdate],
  );

  const clearAllMatches = useCallback(() => {
    clearMatchHistory();
    setMatches([]);
    const active = sessionRef.current;
    if (!active) return;

    markPendingClearAllMatches();
    const emptyStats = computePlayerStats([]);
    setRemoteStats(emptyStats);
    setSyncStatus("syncing");
    void apiClient
      .clearMatches(active.token)
      .then((res) => {
        if (sessionRef.current?.token !== active.token) return;
        clearPendingClearAllMatches();
        persistSessionUpdate(sessionRef.current, res.stats);
        setAuthError(null);
        setSyncStatus("synced");
      })
      .catch((err) => {
        if (sessionRef.current?.token === active.token) {
          handleApiFailure(err);
        }
      });
  }, [apiClient, handleApiFailure, persistSessionUpdate]);

  const clearAuthError = useCallback(() => setAuthError(null), []);

  const localStats = useMemo(() => computePlayerStats(matches), [matches]);
  const effectiveStats = session && remoteStats ? remoteStats : localStats;

  const value = useMemo<AuthContextValue>(
    () => ({
      user: session?.user ?? null,
      token: session?.token ?? null,
      matches,
      stats: effectiveStats,
      syncStatus,
      authError,
      isAuthenticating,
      clearAuthError,
      login,
      register,
      logout,
      syncNow,
      recordMatch,
      recordMatchAccuracy,
      removeMatch,
      clearAllMatches,
    }),
    [
      authError,
      clearAllMatches,
      clearAuthError,
      effectiveStats,
      isAuthenticating,
      login,
      logout,
      matches,
      recordMatch,
      recordMatchAccuracy,
      register,
      removeMatch,
      session,
      syncNow,
      syncStatus,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
