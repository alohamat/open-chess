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
import type { AccountActionResult, AuthSession, SyncStatus } from "./types";

export interface AuthProviderProps {
  children: ReactNode;
  apiClient?: ApiClient;
}

const LOAD_MORE_PAGE_SIZE = 50;

class SessionStaleError extends Error {
  constructor() {
    super("Session changed");
    this.name = "SessionStaleError";
  }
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
  const [nextMatchesCursor, setNextMatchesCursor] = useState<string | null>(null);
  const [hasMoreMatches, setHasMoreMatches] = useState(false);
  const [isLoadingMoreMatches, setIsLoadingMoreMatches] = useState(false);

  const sessionRef = useRef<AuthSession | null>(session);
  const matchesRef = useRef<SavedMatch[]>(matches);
  const sessionEpochRef = useRef(0);
  const refreshPromiseRef = useRef<Promise<AuthSession> | null>(null);
  const pendingMatchOpsRef = useRef<Map<string, Promise<boolean>>>(new Map());

  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  useEffect(() => {
    matchesRef.current = matches;
  }, [matches]);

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

  const clearLocalSessionState = useCallback(() => {
    sessionEpochRef.current += 1;
    refreshPromiseRef.current = null;
    pendingMatchOpsRef.current.clear();
    clearMatchHistory();
    clearPendingMatchDeletions();
    writeMatchHistoryOwner(null);
    matchesRef.current = [];
    setMatches([]);
    setNextMatchesCursor(null);
    setHasMoreMatches(false);
    setIsLoadingMoreMatches(false);
    persistSessionUpdate(null);
    setSyncStatus("idle");
  }, [persistSessionUpdate]);

  const handleApiFailure = useCallback(
    (err: unknown) => {
      if (err instanceof SessionStaleError) {
        return;
      }
      if (err instanceof ApiHttpError) {
        if (err.status === 401) {
          sessionEpochRef.current += 1;
          refreshPromiseRef.current = null;
          persistSessionUpdate(null);
          setNextMatchesCursor(null);
          setHasMoreMatches(false);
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

  const refreshAccessToken = useCallback(
    async (epoch: number): Promise<AuthSession> => {
      if (refreshPromiseRef.current) {
        return refreshPromiseRef.current;
      }
      const task = (async () => {
        const refreshed = await apiClient.refresh();
        if (sessionEpochRef.current !== epoch) {
          throw new SessionStaleError();
        }
        persistSessionUpdate(refreshed, refreshed.user.stats);
        return refreshed;
      })();

      refreshPromiseRef.current = task;
      try {
        return await task;
      } finally {
        if (refreshPromiseRef.current === task) {
          refreshPromiseRef.current = null;
        }
      }
    },
    [apiClient, persistSessionUpdate],
  );

  const withAuthenticatedToken = useCallback(
    async <T,>(epoch: number, fn: (token: string) => Promise<T>): Promise<T> => {
      if (sessionEpochRef.current !== epoch || !sessionRef.current) {
        throw new SessionStaleError();
      }
      let activeToken = sessionRef.current.token;
      if (!activeToken) {
        const refreshed = await refreshAccessToken(epoch);
        activeToken = refreshed.token;
      }
      try {
        return await fn(activeToken);
      } catch (err) {
        if (err instanceof ApiHttpError && err.status === 401) {
          if (sessionEpochRef.current !== epoch) {
            throw new SessionStaleError();
          }
          const refreshed = await refreshAccessToken(epoch);
          if (sessionEpochRef.current !== epoch) {
            throw new SessionStaleError();
          }
          return await fn(refreshed.token);
        }
        throw err;
      }
    },
    [refreshAccessToken],
  );

  const runSyncForSession = useCallback(
    async (epoch: number) => {
      if (sessionEpochRef.current !== epoch || !sessionRef.current) return;
      setSyncStatus("syncing");
      try {
        const pending = readPendingMatchDeletions();
        if (pending.clearAll) {
          await withAuthenticatedToken(epoch, (tok) => apiClient.clearMatches(tok));
          if (sessionEpochRef.current !== epoch) return;
          clearPendingClearAllMatches();
        }

        const remainingDeletes = readPendingMatchDeletions().deletedIds;
        for (const deletedId of remainingDeletes) {
          if (sessionEpochRef.current !== epoch) return;
          try {
            await withAuthenticatedToken(epoch, (tok) =>
              apiClient.deleteMatch(tok, deletedId),
            );
          } catch (err) {
            if (!(err instanceof ApiHttpError && err.status === 404)) {
              throw err;
            }
          }
          if (sessionEpochRef.current !== epoch) return;
          removePendingMatchDeletion(deletedId);
        }

        if (sessionEpochRef.current !== epoch || !sessionRef.current) return;
        const localMatches = readMatchHistory();
        const synced = await withAuthenticatedToken(epoch, (tok) =>
          apiClient.syncMatches(tok, localMatches),
        );
        if (sessionEpochRef.current !== epoch || !sessionRef.current) return;
        writeMatchHistoryOwner(sessionRef.current.user.id);
        const stored = replaceMatchHistory(synced.matches);
        matchesRef.current = stored;
        setMatches(stored);
        setNextMatchesCursor(synced.nextCursor ?? null);
        const inferredHasMore =
          typeof synced.hasMore === "boolean"
            ? synced.hasMore
            : synced.stats.totalGames > stored.length;
        setHasMoreMatches(inferredHasMore);
        persistSessionUpdate(sessionRef.current, synced.stats);
        setAuthError(null);
        setSyncStatus("synced");
      } catch (err) {
        if (sessionEpochRef.current === epoch) {
          handleApiFailure(err);
        }
      }
    },
    [apiClient, handleApiFailure, persistSessionUpdate, withAuthenticatedToken],
  );

  const initialHydratedRef = useRef(false);
  useEffect(() => {
    if (initialHydratedRef.current) return;
    initialHydratedRef.current = true;
    const initialSession = sessionRef.current;
    if (!initialSession) return;
    void runSyncForSession(sessionEpochRef.current);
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
        sessionEpochRef.current += 1;
        const epoch = sessionEpochRef.current;
        refreshPromiseRef.current = null;
        const previousOwner = readMatchHistoryOwner();
        if (previousOwner && previousOwner !== nextSession.user.id) {
          clearMatchHistory();
          clearPendingMatchDeletions();
          matchesRef.current = [];
          setMatches([]);
        }
        setNextMatchesCursor(null);
        setHasMoreMatches(false);
        writeMatchHistoryOwner(nextSession.user.id);
        persistSessionUpdate(nextSession, nextSession.user.stats);
        await runSyncForSession(epoch);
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
    clearLocalSessionState();
    setAuthError(null);
    void apiClient.logout().catch(() => {
      // Best-effort server revocation; local session is already cleared.
    });
  }, [apiClient, clearLocalSessionState]);

  const syncNow = useCallback(async () => {
    if (!sessionRef.current) return;
    await runSyncForSession(sessionEpochRef.current);
  }, [runSyncForSession]);

  const loadMoreMatches = useCallback(async () => {
    const active = sessionRef.current;
    if (!active || isLoadingMoreMatches || !hasMoreMatches) return;
    const epoch = sessionEpochRef.current;
    const currentMatches = matchesRef.current;
    const fallbackBefore =
      !nextMatchesCursor && currentMatches.length > 0
        ? currentMatches[currentMatches.length - 1].playedAt
        : undefined;

    setIsLoadingMoreMatches(true);
    try {
      const page = await withAuthenticatedToken(epoch, (tok) =>
        apiClient.listMatches(tok, {
          limit: LOAD_MORE_PAGE_SIZE,
          cursor: nextMatchesCursor ?? undefined,
          before: fallbackBefore,
        }),
      );
      if (sessionEpochRef.current !== epoch || !sessionRef.current) return;
      setMatches((prev) => {
        const seen = new Set(prev.map((item) => item.id));
        const appended = page.matches.filter((item) => !seen.has(item.id));
        const next = [...prev, ...appended];
        matchesRef.current = next;
        return next;
      });
      setNextMatchesCursor(page.nextCursor ?? null);
      setHasMoreMatches(Boolean(page.hasMore));
      persistSessionUpdate(sessionRef.current, page.stats);
      setAuthError(null);
    } catch (err) {
      if (sessionEpochRef.current === epoch) {
        handleApiFailure(err);
      }
    } finally {
      if (sessionEpochRef.current === epoch) {
        setIsLoadingMoreMatches(false);
      }
    }
  }, [
    apiClient,
    handleApiFailure,
    hasMoreMatches,
    isLoadingMoreMatches,
    nextMatchesCursor,
    persistSessionUpdate,
    withAuthenticatedToken,
  ]);

  const changePassword = useCallback(
    async (
      currentPassword: string,
      newPassword: string,
    ): Promise<AccountActionResult> => {
      if (!sessionRef.current) {
        return { ok: false, error: "Entre na sua conta para alterar a senha." };
      }
      const epoch = sessionEpochRef.current;
      try {
        await withAuthenticatedToken(epoch, (tok) =>
          apiClient.changePassword(tok, currentPassword, newPassword),
        );
        if (sessionEpochRef.current === epoch) {
          clearLocalSessionState();
          setAuthError(null);
        }
        return { ok: true };
      } catch (err) {
        if (err instanceof ApiHttpError) {
          if (err.status === 401 && sessionEpochRef.current === epoch) {
            handleApiFailure(err);
            return {
              ok: false,
              error: "Sua sessão expirou. Entre novamente para continuar.",
            };
          }
          return { ok: false, error: err.message };
        }
        return {
          ok: false,
          error: "Não foi possível conectar ao servidor. Tente novamente.",
        };
      }
    },
    [apiClient, clearLocalSessionState, handleApiFailure, withAuthenticatedToken],
  );

  const deleteAccount = useCallback(
    async (password: string): Promise<AccountActionResult> => {
      if (!sessionRef.current) {
        return { ok: false, error: "Entre na sua conta para excluir a conta." };
      }
      const epoch = sessionEpochRef.current;
      try {
        await withAuthenticatedToken(epoch, (tok) =>
          apiClient.deleteAccount(tok, password),
        );
        if (sessionEpochRef.current === epoch) {
          clearLocalSessionState();
          setAuthError(null);
        }
        return { ok: true };
      } catch (err) {
        if (err instanceof ApiHttpError) {
          if (err.status === 401 && sessionEpochRef.current === epoch) {
            handleApiFailure(err);
            return {
              ok: false,
              error: "Sua sessão expirou. Entre novamente para continuar.",
            };
          }
          return { ok: false, error: err.message };
        }
        return {
          ok: false,
          error: "Não foi possível conectar ao servidor. Tente novamente.",
        };
      }
    },
    [apiClient, clearLocalSessionState, handleApiFailure, withAuthenticatedToken],
  );

  const recordMatch = useCallback(
    (match: SavedMatch) => {
      removePendingMatchDeletion(match.id);
      const previousMatches = matchesRef.current;
      const previousMatch = previousMatches.find((item) => item.id === match.id) ?? null;
      const nextLocal = saveMatchToHistory(match);
      const nextInMemory = [
        match,
        ...previousMatches.filter((item) => item.id !== match.id),
      ];
      matchesRef.current = nextInMemory;
      setMatches(nextInMemory);
      const active = sessionRef.current;
      if (!active) return;

      const epoch = sessionEpochRef.current;
      writeMatchHistoryOwner(active.user.id);
      setRemoteStats((prev) =>
        !prev || prev.totalGames <= previousMatches.length
          ? computePlayerStats(nextLocal)
          : applyPlayerStatsDelta(prev, previousMatch, match),
      );
      setSyncStatus("syncing");
      enqueueMatchOp(match.id, async () => {
        if (sessionEpochRef.current !== epoch || !sessionRef.current) return false;
        try {
          const res = await withAuthenticatedToken(epoch, (tok) =>
            apiClient.createMatch(tok, match),
          );
          if (sessionEpochRef.current !== epoch || !sessionRef.current) return false;
          persistSessionUpdate(sessionRef.current, res.stats);
          setAuthError(null);
          setSyncStatus("synced");
          return true;
        } catch (err) {
          if (sessionEpochRef.current === epoch) {
            handleApiFailure(err);
          }
          return false;
        }
      });
    },
    [
      apiClient,
      enqueueMatchOp,
      handleApiFailure,
      persistSessionUpdate,
      withAuthenticatedToken,
    ],
  );

  const recordMatchAccuracy = useCallback(
    (id: string, accuracy: SavedMatchAccuracy) => {
      const previousMatches = matchesRef.current;
      const previousMatch = previousMatches.find((item) => item.id === id) ?? null;
      const nextLocal = updateMatchAccuracy(id, accuracy);
      const nextInMemory = previousMatches.map((item) =>
        item.id === id ? { ...item, accuracy } : item,
      );
      matchesRef.current = nextInMemory;
      setMatches(nextInMemory);
      const active = sessionRef.current;
      if (!active) return;

      const epoch = sessionEpochRef.current;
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
        if (!prevOk || sessionEpochRef.current !== epoch || !sessionRef.current) {
          return false;
        }
        try {
          const res = await withAuthenticatedToken(epoch, (tok) =>
            apiClient.updateMatchAccuracy(tok, id, accuracy),
          );
          if (sessionEpochRef.current !== epoch || !sessionRef.current) return false;
          persistSessionUpdate(sessionRef.current, res.stats);
          setAuthError(null);
          setSyncStatus("synced");
          return true;
        } catch (err) {
          if (sessionEpochRef.current === epoch) {
            handleApiFailure(err);
          }
          return false;
        }
      });
    },
    [
      apiClient,
      enqueueMatchOp,
      handleApiFailure,
      persistSessionUpdate,
      withAuthenticatedToken,
    ],
  );

  const removeMatch = useCallback(
    (id: string) => {
      const previousMatches = matchesRef.current;
      const previousMatch = previousMatches.find((item) => item.id === id) ?? null;
      const nextLocal = deleteMatchFromHistory(id);
      const nextInMemory = previousMatches.filter((item) => item.id !== id);
      matchesRef.current = nextInMemory;
      setMatches(nextInMemory);
      const active = sessionRef.current;
      if (!active) return;

      const epoch = sessionEpochRef.current;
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
        if (sessionEpochRef.current !== epoch || !sessionRef.current) return false;
        try {
          const res = await withAuthenticatedToken(epoch, (tok) =>
            apiClient.deleteMatch(tok, id),
          );
          if (sessionEpochRef.current !== epoch || !sessionRef.current) return false;
          removePendingMatchDeletion(id);
          persistSessionUpdate(sessionRef.current, res.stats);
          setAuthError(null);
          setSyncStatus("synced");
          return true;
        } catch (err) {
          if (sessionEpochRef.current !== epoch) return false;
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
    [
      apiClient,
      enqueueMatchOp,
      handleApiFailure,
      persistSessionUpdate,
      withAuthenticatedToken,
    ],
  );

  const clearAllMatches = useCallback(() => {
    clearMatchHistory();
    matchesRef.current = [];
    setMatches([]);
    setNextMatchesCursor(null);
    setHasMoreMatches(false);
    const active = sessionRef.current;
    if (!active) return;

    const epoch = sessionEpochRef.current;
    markPendingClearAllMatches();
    const emptyStats = computePlayerStats([]);
    setRemoteStats(emptyStats);
    setSyncStatus("syncing");
    void withAuthenticatedToken(epoch, (tok) => apiClient.clearMatches(tok))
      .then((res) => {
        if (sessionEpochRef.current !== epoch || !sessionRef.current) return;
        clearPendingClearAllMatches();
        persistSessionUpdate(sessionRef.current, res.stats);
        setAuthError(null);
        setSyncStatus("synced");
      })
      .catch((err) => {
        if (sessionEpochRef.current === epoch) {
          handleApiFailure(err);
        }
      });
  }, [apiClient, handleApiFailure, persistSessionUpdate, withAuthenticatedToken]);

  const clearAuthError = useCallback(() => setAuthError(null), []);

  const localStats = useMemo(() => computePlayerStats(matches), [matches]);
  const effectiveStats = session && remoteStats ? remoteStats : localStats;

  const value = useMemo<AuthContextValue>(
    () => ({
      user: session?.user ?? null,
      token: session?.token || null,
      matches,
      stats: effectiveStats,
      syncStatus,
      authError,
      isAuthenticating,
      hasMoreMatches,
      isLoadingMoreMatches,
      clearAuthError,
      login,
      register,
      logout,
      syncNow,
      loadMoreMatches,
      changePassword,
      deleteAccount,
      recordMatch,
      recordMatchAccuracy,
      removeMatch,
      clearAllMatches,
    }),
    [
      authError,
      changePassword,
      clearAllMatches,
      clearAuthError,
      deleteAccount,
      effectiveStats,
      hasMoreMatches,
      isAuthenticating,
      isLoadingMoreMatches,
      loadMoreMatches,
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
