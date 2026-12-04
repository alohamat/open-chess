import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  clearMatchHistory,
  computePlayerStats,
  deleteMatchFromHistory,
  readMatchHistory,
  replaceMatchHistory,
  saveMatchToHistory,
  updateMatchAccuracy,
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
  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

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
      if (err instanceof ApiHttpError && err.status === 401) {
        persistSessionUpdate(null);
        setSyncStatus("idle");
        setAuthError("Sua sessão expirou. Entre novamente para sincronizar.");
        return;
      }
      setSyncStatus("offline");
    },
    [persistSessionUpdate],
  );

  const runSyncForSession = useCallback(
    async (activeSession: AuthSession) => {
      setSyncStatus("syncing");
      try {
        const localMatches = readMatchHistory();
        const synced = await apiClient.syncMatches(activeSession.token, localMatches);
        const stored = replaceMatchHistory(synced.matches);
        setMatches(stored);
        persistSessionUpdate(activeSession, synced.stats);
        setSyncStatus("synced");
      } catch (err) {
        handleApiFailure(err);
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

    void apiClient
      .syncMatches(initialSession.token, readMatchHistory())
      .then((synced) => {
        if (sessionRef.current?.token !== initialSession.token) return;
        const stored = replaceMatchHistory(synced.matches);
        setMatches(stored);
        persistSessionUpdate(initialSession, synced.stats);
        setSyncStatus("synced");
      })
      .catch(handleApiFailure);
  }, [apiClient, handleApiFailure, persistSessionUpdate]);

  const authenticate = useCallback(
    async (mode: "login" | "register", username: string, password: string) => {
      setIsAuthenticating(true);
      setAuthError(null);
      try {
        const nextSession =
          mode === "login"
            ? await apiClient.login(username, password)
            : await apiClient.register(username, password);
        persistSessionUpdate(nextSession, nextSession.user.stats);
        await runSyncForSession(nextSession);
        return true;
      } catch (err) {
        if (err instanceof ApiHttpError) {
          setAuthError(err.message);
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
      const nextLocal = saveMatchToHistory(match);
      setMatches(nextLocal);
      const active = sessionRef.current;
      if (!active) return;

      setRemoteStats(computePlayerStats(nextLocal));
      setSyncStatus("syncing");
      void apiClient
        .createMatch(active.token, match)
        .then((res) => {
          if (sessionRef.current?.token !== active.token) return;
          persistSessionUpdate(sessionRef.current, res.stats);
          setSyncStatus("synced");
        })
        .catch(handleApiFailure);
    },
    [apiClient, handleApiFailure, persistSessionUpdate],
  );

  const recordMatchAccuracy = useCallback(
    (id: string, accuracy: SavedMatchAccuracy) => {
      const nextLocal = updateMatchAccuracy(id, accuracy);
      setMatches(nextLocal);
      const active = sessionRef.current;
      if (!active) return;

      setRemoteStats(computePlayerStats(nextLocal));
      setSyncStatus("syncing");
      void apiClient
        .updateMatchAccuracy(active.token, id, accuracy)
        .then((res) => {
          if (sessionRef.current?.token !== active.token) return;
          persistSessionUpdate(sessionRef.current, res.stats);
          setSyncStatus("synced");
        })
        .catch(handleApiFailure);
    },
    [apiClient, handleApiFailure, persistSessionUpdate],
  );

  const removeMatch = useCallback(
    (id: string) => {
      const nextLocal = deleteMatchFromHistory(id);
      setMatches(nextLocal);
      const active = sessionRef.current;
      if (!active) return;

      setRemoteStats(computePlayerStats(nextLocal));
      setSyncStatus("syncing");
      void apiClient
        .deleteMatch(active.token, id)
        .then((res) => {
          if (sessionRef.current?.token !== active.token) return;
          persistSessionUpdate(sessionRef.current, res.stats);
          setSyncStatus("synced");
        })
        .catch(handleApiFailure);
    },
    [apiClient, handleApiFailure, persistSessionUpdate],
  );

  const clearAllMatches = useCallback(() => {
    clearMatchHistory();
    setMatches([]);
    const active = sessionRef.current;
    if (!active) return;

    const emptyStats = computePlayerStats([]);
    setRemoteStats(emptyStats);
    setSyncStatus("syncing");
    void apiClient
      .clearMatches(active.token)
      .then((res) => {
        if (sessionRef.current?.token !== active.token) return;
        persistSessionUpdate(sessionRef.current, res.stats);
        setSyncStatus("synced");
      })
      .catch(handleApiFailure);
  }, [apiClient, handleApiFailure, persistSessionUpdate]);

  const clearAuthError = useCallback(() => setAuthError(null), []);

  const localStats = useMemo(() => computePlayerStats(matches), [matches]);
  const effectiveStats =
    session && syncStatus === "synced" && remoteStats ? remoteStats : localStats;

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
