import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  MATCH_HISTORY_STORAGE_KEY,
  readMatchHistory,
  saveMatchToHistory,
  type SavedMatch,
} from "../matchHistory";
import { AuthProvider } from "./AuthProvider";
import { useAuth } from "./authContext";
import { createApiClient } from "./client";

function sampleMatch(id: string): SavedMatch {
  return {
    id,
    playedAt: "2026-12-04T15:00:00.000Z",
    mode: "bot",
    opponentLabel: "Stockfish (1320 Elo)",
    playerColor: "w",
    whiteName: "Você",
    blackName: "Stockfish",
    result: "1-0",
    resultReason: "Xeque-mate",
    timeControl: "5+0",
    movesCount: 20,
    accuracy: { white: 91.2, black: 74.0 },
    pgn: "1. e4 e5 1-0",
  };
}

describe("AuthProvider & API sync (#23)", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("syncs pre-existing local matches upon login and updates live stats", async () => {
    const localMatch = sampleMatch("local-pre-login");
    saveMatchToHistory(localMatch);

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/auth/login") && init?.method === "POST") {
        return new Response(
          JSON.stringify({
            token: "jwt-123",
            user: {
              id: "u1",
              username: "Kasparov",
              createdAt: "2026-12-04T10:00:00Z",
              stats: {
                totalGames: 0,
                ratedGames: 0,
                wins: 0,
                draws: 0,
                losses: 0,
                winRate: 0,
                averageAccuracy: null,
                reviewedGames: 0,
              },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/api/matches/sync") && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as { matches: SavedMatch[] };
        expect(body.matches.map((m) => m.id)).toEqual(["local-pre-login"]);
        return new Response(
          JSON.stringify({
            matches: body.matches,
            stats: {
              totalGames: 1,
              ratedGames: 1,
              wins: 1,
              draws: 0,
              losses: 0,
              winRate: 100,
              averageAccuracy: 91.2,
              reviewedGames: 1,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      throw new Error(`Unexpected request: ${url}`);
    });

    const api = createApiClient({ baseUrl: "http://localhost:8080", fetchFn: fetchMock });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <AuthProvider apiClient={api}>{children}</AuthProvider>
    );

    const { result } = renderHook(() => useAuth(), { wrapper });

    await act(async () => {
      await result.current.login("Kasparov", "secret123");
    });

    await waitFor(() => {
      expect(result.current.user?.username).toBe("Kasparov");
      expect(result.current.syncStatus).toBe("synced");
      expect(result.current.stats.winRate).toBe(100);
      expect(result.current.stats.averageAccuracy).toBe(91.2);
    });
  });

  it("falls back cleanly to local storage and marks offline when backend is unreachable", async () => {
    window.localStorage.setItem(
      "open-chess:auth-session",
      JSON.stringify({
        token: "jwt-offline",
        user: {
          id: "u2",
          username: "Morphy",
          createdAt: "2026-12-04T10:00:00Z",
          stats: {
            totalGames: 0,
            ratedGames: 0,
            wins: 0,
            draws: 0,
            losses: 0,
            winRate: 0,
            averageAccuracy: null,
            reviewedGames: 0,
          },
        },
      }),
    );

    const fetchMock = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });

    const api = createApiClient({ baseUrl: "http://localhost:8080", fetchFn: fetchMock });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <AuthProvider apiClient={api}>{children}</AuthProvider>
    );

    const { result } = renderHook(() => useAuth(), { wrapper });

    await waitFor(() => {
      expect(result.current.syncStatus).toBe("offline");
    });

    act(() => {
      result.current.recordMatch(sampleMatch("offline-m1"));
    });

    expect(result.current.matches.map((m) => m.id)).toEqual(["offline-m1"]);
    expect(result.current.stats.wins).toBe(1);
    expect(result.current.user?.username).toBe("Morphy");
  });

  it("serializes PATCH /api/matches/{id}/accuracy after an in-flight POST /api/matches (#27)", async () => {
    const emptyStats = {
      totalGames: 0,
      ratedGames: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      winRate: 0,
      averageAccuracy: null,
      reviewedGames: 0,
    };
    window.localStorage.setItem(
      "open-chess:auth-session",
      JSON.stringify({
        token: "jwt-order",
        user: {
          id: "u-order",
          username: "Botvinnik",
          createdAt: "2026-12-04T10:00:00Z",
          stats: emptyStats,
        },
      }),
    );

    let resolveCreate!: () => void;
    const callOrder: string[] = [];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";

      if (url.endsWith("/api/matches/sync") && method === "POST") {
        return new Response(JSON.stringify({ matches: [], stats: emptyStats }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.endsWith("/api/matches") && method === "POST") {
        callOrder.push("POST:start");
        await new Promise<void>((resolve) => {
          resolveCreate = resolve;
        });
        callOrder.push("POST:end");
        return new Response(
          JSON.stringify({
            match: JSON.parse(String(init?.body)),
            stats: {
              ...emptyStats,
              totalGames: 1,
              ratedGames: 1,
              wins: 1,
              winRate: 100,
            },
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/api/matches/race-m1/accuracy") && method === "PATCH") {
        callOrder.push("PATCH");
        return new Response(
          JSON.stringify({
            match: { ...sampleMatch("race-m1"), accuracy: { white: 93.5, black: 81.0 } },
            stats: {
              ...emptyStats,
              totalGames: 1,
              ratedGames: 1,
              wins: 1,
              winRate: 100,
              averageAccuracy: 93.5,
              reviewedGames: 1,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });

    const api = createApiClient({ baseUrl: "http://localhost:8080", fetchFn: fetchMock });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <AuthProvider apiClient={api}>{children}</AuthProvider>
    );
    const { result } = renderHook(() => useAuth(), { wrapper });

    await waitFor(() => {
      expect(result.current.syncStatus).toBe("synced");
    });

    act(() => {
      result.current.recordMatch({ ...sampleMatch("race-m1"), accuracy: null });
      result.current.recordMatchAccuracy("race-m1", { white: 93.5, black: 81.0 });
    });

    // While POST is still in flight, PATCH must not have fired yet
    expect(callOrder).toEqual(["POST:start"]);

    await act(async () => {
      resolveCreate();
    });

    await waitFor(() => {
      expect(callOrder).toEqual(["POST:start", "POST:end", "PATCH"]);
      expect(result.current.syncStatus).toBe("synced");
      expect(result.current.stats.averageAccuracy).toBe(93.5);
    });
  });

  it("clears match history on logout so Account A matches never leak into Account B (#27)", async () => {
    const emptyStats = {
      totalGames: 0,
      ratedGames: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      winRate: 0,
      averageAccuracy: null,
      reviewedGames: 0,
    };
    const accountAMatch = sampleMatch("account-a-m1");
    const syncedPayloadsByToken: Record<string, string[][]> = {};

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const authHeader = (init?.headers as Record<string, string> | undefined)?.Authorization ?? "";

      if (url.endsWith("/api/auth/login") && method === "POST") {
        const { username } = JSON.parse(String(init?.body)) as { username: string };
        if (username === "AccountA") {
          return new Response(
            JSON.stringify({
              token: "jwt-a",
              user: { id: "u-a", username: "AccountA", createdAt: "2026-12-04T10:00:00Z", stats: emptyStats },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({
            token: "jwt-b",
            user: { id: "u-b", username: "AccountB", createdAt: "2026-12-04T10:00:00Z", stats: emptyStats },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      if (url.endsWith("/api/matches/sync") && method === "POST") {
        const body = JSON.parse(String(init?.body)) as { matches: SavedMatch[] };
        syncedPayloadsByToken[authHeader] = syncedPayloadsByToken[authHeader] ?? [];
        syncedPayloadsByToken[authHeader].push(body.matches.map((m) => m.id));

        if (authHeader === "Bearer jwt-a") {
          return new Response(
            JSON.stringify({
              matches: [accountAMatch],
              stats: { ...emptyStats, totalGames: 1, ratedGames: 1, wins: 1, winRate: 100 },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({
            matches: body.matches,
            stats: emptyStats,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/api/auth/logout") && method === "POST") {
        return new Response(JSON.stringify({ status: "ok" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });

    const api = createApiClient({ baseUrl: "http://localhost:8080", fetchFn: fetchMock });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <AuthProvider apiClient={api}>{children}</AuthProvider>
    );
    const { result } = renderHook(() => useAuth(), { wrapper });

    await act(async () => {
      await result.current.login("AccountA", "secret123");
    });

    expect(result.current.matches.map((m) => m.id)).toEqual(["account-a-m1"]);
    expect(readMatchHistory().map((m) => m.id)).toEqual(["account-a-m1"]);

    act(() => {
      result.current.logout();
    });

    expect(result.current.user).toBeNull();
    expect(result.current.matches).toEqual([]);
    expect(window.localStorage.getItem(MATCH_HISTORY_STORAGE_KEY)).toBeNull();

    await act(async () => {
      await result.current.login("AccountB", "secret123");
    });

    expect(syncedPayloadsByToken["Bearer jwt-b"]).toEqual([[]]);
    expect(result.current.matches).toEqual([]);
  });

  it("reconciles offline match deletions on reconnect without resurrecting deleted matches (#27)", async () => {
    const serverMatches = new Map<string, SavedMatch>([
      ["m-keep", sampleMatch("m-keep")],
      ["m-delete", sampleMatch("m-delete")],
    ]);
    let online = true;
    const callOrder: string[] = [];

    const makeStats = () => ({
      totalGames: serverMatches.size,
      ratedGames: serverMatches.size,
      wins: serverMatches.size,
      draws: 0,
      losses: 0,
      winRate: serverMatches.size > 0 ? 100 : 0,
      averageAccuracy: serverMatches.size > 0 ? 91.2 : null,
      reviewedGames: serverMatches.size,
    });

    window.localStorage.setItem(
      "open-chess:auth-session",
      JSON.stringify({
        token: "jwt-del",
        user: {
          id: "u-del",
          username: "Karpov",
          createdAt: "2026-12-04T10:00:00Z",
          stats: makeStats(),
        },
      }),
    );

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (!online) {
        throw new TypeError("Failed to fetch");
      }
      const url = String(input);
      const method = init?.method ?? "GET";

      if (method === "DELETE" && url.includes("/api/matches/")) {
        const id = decodeURIComponent(url.split("/api/matches/")[1]);
        callOrder.push(`DELETE:${id}`);
        if (!serverMatches.has(id)) {
          return new Response(JSON.stringify({ error: "Partida não encontrada." }), {
            status: 404,
            headers: { "Content-Type": "application/json" },
          });
        }
        serverMatches.delete(id);
        return new Response(JSON.stringify({ stats: makeStats() }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      if (method === "POST" && url.endsWith("/api/matches/sync")) {
        callOrder.push("SYNC");
        const body = JSON.parse(String(init?.body)) as { matches: SavedMatch[] };
        for (const m of body.matches) {
          serverMatches.set(m.id, m);
        }
        return new Response(
          JSON.stringify({
            matches: Array.from(serverMatches.values()),
            stats: makeStats(),
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });

    const api = createApiClient({ baseUrl: "http://localhost:8080", fetchFn: fetchMock });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <AuthProvider apiClient={api}>{children}</AuthProvider>
    );
    const { result } = renderHook(() => useAuth(), { wrapper });

    await waitFor(() => {
      expect(result.current.syncStatus).toBe("synced");
      expect(result.current.matches.map((m) => m.id)).toEqual(["m-keep", "m-delete"]);
    });

    // Go offline and delete an existing server match + a match created offline
    online = false;
    callOrder.length = 0;

    act(() => {
      result.current.recordMatch(sampleMatch("m-temp-offline"));
      result.current.removeMatch("m-temp-offline");
      result.current.removeMatch("m-delete");
    });

    await waitFor(() => {
      expect(result.current.syncStatus).toBe("offline");
    });
    expect(result.current.matches.map((m) => m.id)).toEqual(["m-keep"]);

    // Reconnect and sync
    online = true;
    await act(async () => {
      await result.current.syncNow();
    });

    expect(result.current.syncStatus).toBe("synced");
    expect(callOrder.indexOf("DELETE:m-delete")).toBeGreaterThanOrEqual(0);
    expect(callOrder.indexOf("DELETE:m-delete")).toBeLessThan(callOrder.indexOf("SYNC"));
    expect(result.current.matches.map((m) => m.id)).toEqual(["m-keep"]);
    expect(serverMatches.has("m-delete")).toBe(false);
  });

  it("reconciles offline clearAllMatches on reconnect without resurrecting old matches (#27)", async () => {
    const serverMatches = new Map<string, SavedMatch>([
      ["m-1", sampleMatch("m-1")],
      ["m-2", sampleMatch("m-2")],
    ]);
    let online = true;
    const callOrder: string[] = [];

    const makeStats = () => ({
      totalGames: serverMatches.size,
      ratedGames: serverMatches.size,
      wins: serverMatches.size,
      draws: 0,
      losses: 0,
      winRate: serverMatches.size > 0 ? 100 : 0,
      averageAccuracy: serverMatches.size > 0 ? 91.2 : null,
      reviewedGames: serverMatches.size,
    });

    window.localStorage.setItem(
      "open-chess:auth-session",
      JSON.stringify({
        token: "jwt-clear",
        user: {
          id: "u-clear",
          username: "Spassky",
          createdAt: "2026-12-04T10:00:00Z",
          stats: makeStats(),
        },
      }),
    );

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (!online) {
        throw new TypeError("Failed to fetch");
      }
      const url = String(input);
      const method = init?.method ?? "GET";

      if (method === "DELETE" && url.endsWith("/api/matches")) {
        callOrder.push("CLEAR_ALL");
        serverMatches.clear();
        return new Response(JSON.stringify({ stats: makeStats() }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      if (method === "POST" && url.endsWith("/api/matches/sync")) {
        callOrder.push("SYNC");
        const body = JSON.parse(String(init?.body)) as { matches: SavedMatch[] };
        for (const m of body.matches) {
          serverMatches.set(m.id, m);
        }
        return new Response(
          JSON.stringify({
            matches: Array.from(serverMatches.values()),
            stats: makeStats(),
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });

    const api = createApiClient({ baseUrl: "http://localhost:8080", fetchFn: fetchMock });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <AuthProvider apiClient={api}>{children}</AuthProvider>
    );
    const { result } = renderHook(() => useAuth(), { wrapper });

    await waitFor(() => {
      expect(result.current.syncStatus).toBe("synced");
      expect(result.current.matches).toHaveLength(2);
    });

    online = false;
    callOrder.length = 0;

    act(() => {
      result.current.clearAllMatches();
      result.current.recordMatch(sampleMatch("m-after-clear"));
    });

    await waitFor(() => {
      expect(result.current.syncStatus).toBe("offline");
    });

    online = true;
    await act(async () => {
      await result.current.syncNow();
    });

    expect(result.current.syncStatus).toBe("synced");
    expect(callOrder).toEqual(["CLEAR_ALL", "SYNC"]);
    expect(result.current.matches.map((m) => m.id)).toEqual(["m-after-clear"]);
  });

  it("surfaces 4xx errors without marking offline, while marking 5xx as offline (#27)", async () => {
    const emptyStats = {
      totalGames: 0,
      ratedGames: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      winRate: 0,
      averageAccuracy: null,
      reviewedGames: 0,
    };

    window.localStorage.setItem(
      "open-chess:auth-session",
      JSON.stringify({
        token: "jwt-err",
        user: {
          id: "u-err",
          username: "Petrosian",
          createdAt: "2026-12-04T10:00:00Z",
          stats: emptyStats,
        },
      }),
    );

    let mode: "ok" | "400" | "500" = "ok";
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";

      if (url.endsWith("/api/matches/sync") && method === "POST") {
        if (mode === "500") {
          return new Response(JSON.stringify({ error: "Erro interno" }), {
            status: 500,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(JSON.stringify({ matches: [], stats: emptyStats }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      if (url.endsWith("/api/matches") && method === "POST") {
        if (mode === "400") {
          return new Response(
            JSON.stringify({ error: "PGN da partida é obrigatório." }),
            { status: 400, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({
            match: JSON.parse(String(init?.body)),
            stats: { ...emptyStats, totalGames: 1 },
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        );
      }

      throw new Error(`Unexpected request: ${method} ${url}`);
    });

    const api = createApiClient({ baseUrl: "http://localhost:8080", fetchFn: fetchMock });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <AuthProvider apiClient={api}>{children}</AuthProvider>
    );
    const { result } = renderHook(() => useAuth(), { wrapper });

    await waitFor(() => {
      expect(result.current.syncStatus).toBe("synced");
    });

    // 400 validation error must NOT mark offline and must surface error message
    mode = "400";
    act(() => {
      result.current.recordMatch({ ...sampleMatch("bad-pgn"), pgn: "" });
    });

    await waitFor(() => {
      expect(result.current.authError).toBe("PGN da partida é obrigatório.");
    });
    expect(result.current.syncStatus).not.toBe("offline");
    expect(result.current.syncStatus).not.toBe("syncing");

    // Successful sync clears the 4xx error
    mode = "ok";
    await act(async () => {
      await result.current.syncNow();
    });
    expect(result.current.syncStatus).toBe("synced");
    expect(result.current.authError).toBeNull();

    // 500 server error DOES mark offline
    mode = "500";
    await act(async () => {
      await result.current.syncNow();
    });
    expect(result.current.syncStatus).toBe("offline");
  });

  it("aborts hanging API requests via timeout so login and sync never hang indefinitely (#27)", async () => {
    const hangingFetch = vi.fn(
      (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          const onAbort = () => {
            const err = new DOMException("The operation was aborted due to timeout", "TimeoutError");
            reject(err);
          };
          if (init?.signal?.aborted) {
            onAbort();
            return;
          }
          init?.signal?.addEventListener("abort", onAbort, { once: true });
        }),
    );

    const api = createApiClient({
      baseUrl: "http://localhost:8080",
      fetchFn: hangingFetch,
      timeoutMs: 40,
    });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <AuthProvider apiClient={api}>{children}</AuthProvider>
    );
    const { result } = renderHook(() => useAuth(), { wrapper });

    let ok = true;
    await act(async () => {
      ok = await result.current.login("Tal", "secret123");
    });

    expect(ok).toBe(false);
    expect(result.current.isAuthenticating).toBe(false);
    expect(result.current.authError).toBeTruthy();
  });

  it("preserves >100-match server stats without jumping when toggling syncing/offline or mutating locally (#27)", async () => {
    const serverTotalStats = {
      totalGames: 150,
      ratedGames: 150,
      wins: 90,
      draws: 15,
      losses: 45,
      winRate: 60,
      averageAccuracy: 82.0,
      reviewedGames: 50,
    };
    const cachedMatches = Array.from({ length: 100 }, (_, idx) =>
      sampleMatch(`cached-${idx}`),
    );

    window.localStorage.setItem(
      "open-chess:auth-session",
      JSON.stringify({
        token: "jwt-150",
        user: {
          id: "u-150",
          username: "Carlsen",
          createdAt: "2026-12-04T10:00:00Z",
          stats: serverTotalStats,
        },
      }),
    );

    let syncAttempt = 0;
    let rejectPendingSync!: (err: Error) => void;

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";

      if (url.endsWith("/api/matches/sync") && method === "POST") {
        syncAttempt += 1;
        if (syncAttempt === 1) {
          return new Response(
            JSON.stringify({ matches: cachedMatches, stats: serverTotalStats }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Promise<Response>((_resolve, reject) => {
          rejectPendingSync = reject;
        });
      }

      throw new TypeError("Failed to fetch");
    });

    const api = createApiClient({ baseUrl: "http://localhost:8080", fetchFn: fetchMock });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <AuthProvider apiClient={api}>{children}</AuthProvider>
    );
    const { result } = renderHook(() => useAuth(), { wrapper });

    await waitFor(() => {
      expect(result.current.syncStatus).toBe("synced");
    });
    expect(result.current.matches).toHaveLength(100);
    expect(result.current.stats.totalGames).toBe(150);
    expect(result.current.stats.winRate).toBe(60);

    // Start a sync -> syncStatus becomes "syncing", stats must NOT jump to 100 / 100%
    let syncPromise!: Promise<void>;
    act(() => {
      syncPromise = result.current.syncNow();
    });
    expect(result.current.syncStatus).toBe("syncing");
    expect(result.current.stats.totalGames).toBe(150);
    expect(result.current.stats.winRate).toBe(60);

    // Fail sync -> syncStatus becomes "offline", stats still must NOT jump to 100 / 100%
    await act(async () => {
      rejectPendingSync(new TypeError("Failed to fetch"));
      await syncPromise;
    });
    expect(result.current.syncStatus).toBe("offline");
    expect(result.current.stats.totalGames).toBe(150);
    expect(result.current.stats.winRate).toBe(60);

    // Play match #151 while offline -> incremental update on top of 150, NOT clobbered to 100
    act(() => {
      result.current.recordMatch({
        ...sampleMatch("m-151"),
        accuracy: null,
      });
    });
    expect(result.current.stats.totalGames).toBe(151);
    expect(result.current.stats.wins).toBe(91);

    // Delete match #151 while offline -> returns to 150 / 90
    act(() => {
      result.current.removeMatch("m-151");
    });
    expect(result.current.stats.totalGames).toBe(150);
    expect(result.current.stats.wins).toBe(90);
  });

  it("never stores JWT in localStorage and refreshes via HttpOnly cookie on reload and 401 expiry (#38)", async () => {
    const emptyStats = {
      totalGames: 0,
      ratedGames: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      winRate: 0,
      averageAccuracy: null,
      reviewedGames: 0,
    };

    // Simulate page reload with only persisted user metadata (no JWT token in localStorage)
    window.localStorage.setItem(
      "open-chess:auth-session",
      JSON.stringify({
        user: {
          id: "u-refresh",
          username: "Alekhine",
          createdAt: "2026-12-04T10:00:00Z",
          stats: emptyStats,
        },
      }),
    );

    let refreshCount = 0;
    let createCalls = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const authHeader = (init?.headers as Record<string, string> | undefined)?.Authorization ?? "";

      expect(init?.credentials).toBe("include");

      if (url.endsWith("/api/auth/refresh") && method === "POST") {
        refreshCount += 1;
        return new Response(
          JSON.stringify({
            token: `fresh-jwt-${refreshCount}`,
            user: {
              id: "u-refresh",
              username: "Alekhine",
              createdAt: "2026-12-04T10:00:00Z",
              stats: emptyStats,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      if (url.endsWith("/api/matches/sync") && method === "POST") {
        expect(authHeader).toBe("Bearer fresh-jwt-1");
        return new Response(
          JSON.stringify({ matches: [], stats: emptyStats, nextCursor: null, hasMore: false }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      if (url.endsWith("/api/matches") && method === "POST") {
        createCalls += 1;
        if (createCalls === 1) {
          // Simulate short-lived access token expiring mid-session
          expect(authHeader).toBe("Bearer fresh-jwt-1");
          return new Response(JSON.stringify({ error: "Sessão inválida ou expirada." }), {
            status: 401,
            headers: { "Content-Type": "application/json" },
          });
        }
        expect(authHeader).toBe("Bearer fresh-jwt-2");
        return new Response(
          JSON.stringify({
            match: JSON.parse(String(init?.body)),
            stats: { ...emptyStats, totalGames: 1, ratedGames: 1, wins: 1, winRate: 100 },
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        );
      }

      throw new Error(`Unexpected request: ${method} ${url}`);
    });

    const api = createApiClient({ baseUrl: "http://localhost:8080", fetchFn: fetchMock });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <AuthProvider apiClient={api}>{children}</AuthProvider>
    );
    const { result } = renderHook(() => useAuth(), { wrapper });

    await waitFor(() => {
      expect(result.current.syncStatus).toBe("synced");
    });

    expect(refreshCount).toBe(1);
    expect(result.current.token).toBe("fresh-jwt-1");
    const storedRaw = window.localStorage.getItem("open-chess:auth-session");
    expect(storedRaw).toBeTruthy();
    expect(storedRaw).not.toContain("fresh-jwt-1");

    // Record match when access token expires -> auto-refreshes and retries transparently
    act(() => {
      result.current.recordMatch(sampleMatch("after-expiry-m1"));
    });

    await waitFor(() => {
      expect(result.current.syncStatus).toBe("synced");
      expect(result.current.token).toBe("fresh-jwt-2");
    });
    expect(refreshCount).toBe(2);
    expect(createCalls).toBe(2);
    expect(result.current.stats.totalGames).toBe(1);
  });

  it("paginates match history beyond 100 matches via loadMoreMatches (#38)", async () => {
    const totalStats = {
      totalGames: 105,
      ratedGames: 105,
      wins: 105,
      draws: 0,
      losses: 0,
      winRate: 100,
      averageAccuracy: 91.2,
      reviewedGames: 105,
    };
    const page1 = Array.from({ length: 100 }, (_, i) => sampleMatch(`p1-${i}`));
    const page2 = Array.from({ length: 5 }, (_, i) => sampleMatch(`p2-${i}`));

    window.localStorage.setItem(
      "open-chess:auth-session",
      JSON.stringify({
        token: "jwt-page",
        user: {
          id: "u-page",
          username: "Anand",
          createdAt: "2026-12-04T10:00:00Z",
          stats: totalStats,
        },
      }),
    );

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";

      if (url.endsWith("/api/matches/sync") && method === "POST") {
        return new Response(
          JSON.stringify({
            matches: page1,
            stats: totalStats,
            nextCursor: "cursor-page-2",
            hasMore: true,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      if (url.includes("/api/matches?") && method === "GET") {
        expect(url).toContain("cursor=cursor-page-2");
        return new Response(
          JSON.stringify({
            matches: page2,
            stats: totalStats,
            nextCursor: null,
            hasMore: false,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      throw new Error(`Unexpected request: ${method} ${url}`);
    });

    const api = createApiClient({ baseUrl: "http://localhost:8080", fetchFn: fetchMock });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <AuthProvider apiClient={api}>{children}</AuthProvider>
    );
    const { result } = renderHook(() => useAuth(), { wrapper });

    await waitFor(() => {
      expect(result.current.syncStatus).toBe("synced");
    });
    expect(result.current.matches).toHaveLength(100);
    expect(result.current.hasMoreMatches).toBe(true);

    await act(async () => {
      await result.current.loadMoreMatches();
    });

    expect(result.current.matches).toHaveLength(105);
    expect(result.current.hasMoreMatches).toBe(false);
    // localStorage cache remains capped at 100 while in-memory list holds all 105
    expect(readMatchHistory()).toHaveLength(100);
  });

  it("serializes clearAllMatches after an in-flight POST /api/matches and before subsequent POST (#39)", async () => {
    const emptyStats = {
      totalGames: 0,
      ratedGames: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      winRate: 0,
      averageAccuracy: null,
      reviewedGames: 0,
    };
    const oneWinStats = {
      ...emptyStats,
      totalGames: 1,
      ratedGames: 1,
      wins: 1,
      winRate: 100,
    };

    window.localStorage.setItem(
      "open-chess:auth-session",
      JSON.stringify({
        token: "jwt-clear-barrier",
        user: {
          id: "u-clear-barrier",
          username: "Capablanca",
          createdAt: "2026-12-04T10:00:00Z",
          stats: emptyStats,
        },
      }),
    );

    const callOrder: string[] = [];
    let resolveFirstPost!: () => void;
    let resolveDelete!: () => void;

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";

      if (url.endsWith("/api/matches/sync") && method === "POST") {
        return new Response(JSON.stringify({ matches: [], stats: emptyStats }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      if (url.endsWith("/api/matches") && method === "POST") {
        const match = JSON.parse(String(init?.body)) as SavedMatch;
        callOrder.push(`POST:${match.id}:start`);
        if (match.id === "pre-clear") {
          await new Promise<void>((resolve) => {
            resolveFirstPost = resolve;
          });
        }
        callOrder.push(`POST:${match.id}:end`);
        return new Response(JSON.stringify({ match, stats: oneWinStats }), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        });
      }

      if (url.endsWith("/api/matches") && method === "DELETE") {
        callOrder.push("DELETE:start");
        await new Promise<void>((resolve) => {
          resolveDelete = resolve;
        });
        callOrder.push("DELETE:end");
        return new Response(JSON.stringify({ stats: emptyStats }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      throw new Error(`Unexpected request: ${method} ${url}`);
    });

    const api = createApiClient({ baseUrl: "http://localhost:8080", fetchFn: fetchMock });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <AuthProvider apiClient={api}>{children}</AuthProvider>
    );
    const { result } = renderHook(() => useAuth(), { wrapper });

    await waitFor(() => {
      expect(result.current.syncStatus).toBe("synced");
    });

    // 1. Start slow POST for pre-clear match, then trigger clearAllMatches, then record a post-clear match
    act(() => {
      result.current.recordMatch(sampleMatch("pre-clear"));
      result.current.clearAllMatches();
      result.current.recordMatch(sampleMatch("post-clear"));
    });

    // DELETE must wait for pre-clear POST, and post-clear POST must wait for DELETE
    expect(callOrder).toEqual(["POST:pre-clear:start"]);
    expect(result.current.syncStatus).toBe("syncing");

    // 2. Finish pre-clear POST -> DELETE starts next, post-clear still blocked
    await act(async () => {
      resolveFirstPost();
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(callOrder).toEqual([
        "POST:pre-clear:start",
        "POST:pre-clear:end",
        "DELETE:start",
      ]);
    });
    expect(result.current.syncStatus).toBe("syncing");

    // 3. Finish DELETE -> post-clear POST runs last and stats reflect only post-clear
    await act(async () => {
      resolveDelete();
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(result.current.syncStatus).toBe("synced");
    });

    expect(callOrder).toEqual([
      "POST:pre-clear:start",
      "POST:pre-clear:end",
      "DELETE:start",
      "DELETE:end",
      "POST:post-clear:start",
      "POST:post-clear:end",
    ]);
    expect(result.current.matches.map((m) => m.id)).toEqual(["post-clear"]);
    expect(result.current.stats.totalGames).toBe(1);
  });

  it("tracks concurrent in-flight ops and failures before reporting synced (#39)", async () => {
    const emptyStats = {
      totalGames: 0,
      ratedGames: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      winRate: 0,
      averageAccuracy: null,
      reviewedGames: 0,
    };

    window.localStorage.setItem(
      "open-chess:auth-session",
      JSON.stringify({
        token: "jwt-concurrent",
        user: {
          id: "u-concurrent",
          username: "Tal",
          createdAt: "2026-12-04T10:00:00Z",
          stats: emptyStats,
        },
      }),
    );

    let resolveM1!: () => void;
    let rejectM2!: (err: Error) => void;

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";

      if (url.endsWith("/api/matches/sync") && method === "POST") {
        return new Response(JSON.stringify({ matches: [], stats: emptyStats }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      if (url.endsWith("/api/matches") && method === "POST") {
        const match = JSON.parse(String(init?.body)) as SavedMatch;
        if (match.id === "m-ok") {
          await new Promise<void>((resolve) => {
            resolveM1 = resolve;
          });
          return new Response(JSON.stringify({ match, stats: emptyStats }), {
            status: 201,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (match.id === "m-fail") {
          await new Promise<void>((_, reject) => {
            rejectM2 = reject;
          });
        }
      }

      throw new Error(`Unexpected request: ${method} ${url}`);
    });

    const api = createApiClient({ baseUrl: "http://localhost:8080", fetchFn: fetchMock });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <AuthProvider apiClient={api}>{children}</AuthProvider>
    );
    const { result } = renderHook(() => useAuth(), { wrapper });

    await waitFor(() => {
      expect(result.current.syncStatus).toBe("synced");
    });

    act(() => {
      result.current.recordMatch(sampleMatch("m-ok"));
      result.current.recordMatch(sampleMatch("m-fail"));
    });
    expect(result.current.syncStatus).toBe("syncing");

    // m-ok finishes first, but m-fail is still in flight -> must stay "syncing"
    await act(async () => {
      resolveM1();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(result.current.syncStatus).toBe("syncing");

    // m-fail fails -> transitions to "offline"
    await act(async () => {
      rejectM2(new TypeError("Failed to fetch"));
      await Promise.resolve();
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(result.current.syncStatus).toBe("offline");
    });
  });

  it("automatically triggers syncNow when browser online event fires after offline state (#39)", async () => {
    const emptyStats = {
      totalGames: 0,
      ratedGames: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      winRate: 0,
      averageAccuracy: null,
      reviewedGames: 0,
    };

    window.localStorage.setItem(
      "open-chess:auth-session",
      JSON.stringify({
        token: "jwt-online-recovery",
        user: {
          id: "u-online-recovery",
          username: "Carlsen",
          createdAt: "2026-12-04T10:00:00Z",
          stats: emptyStats,
        },
      }),
    );

    let serverOnline = false;
    let syncCalls = 0;

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";

      if (!serverOnline) {
        throw new TypeError("Failed to fetch");
      }

      if (url.endsWith("/api/matches/sync") && method === "POST") {
        syncCalls += 1;
        const body = JSON.parse(String(init?.body)) as { matches: SavedMatch[] };
        return new Response(
          JSON.stringify({
            matches: body.matches,
            stats: {
              ...emptyStats,
              totalGames: body.matches.length,
              ratedGames: body.matches.length,
              wins: body.matches.length,
              winRate: body.matches.length > 0 ? 100 : 0,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      throw new Error(`Unexpected request: ${method} ${url}`);
    });

    const api = createApiClient({ baseUrl: "http://localhost:8080", fetchFn: fetchMock });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <AuthProvider apiClient={api}>{children}</AuthProvider>
    );
    const { result } = renderHook(() => useAuth(), { wrapper });

    await waitFor(() => {
      expect(result.current.syncStatus).toBe("offline");
    });

    act(() => {
      result.current.recordMatch(sampleMatch("offline-recover-m1"));
    });

    await waitFor(() => {
      expect(result.current.syncStatus).toBe("offline");
    });

    // Browser regains connectivity -> online event triggers automatic resync
    serverOnline = true;
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });

    await waitFor(() => {
      expect(result.current.syncStatus).toBe("synced");
    });
    expect(syncCalls).toBe(1);
    expect(result.current.stats.totalGames).toBe(1);
  });

  it("falls back to POST /api/matches upsert when PATCH /api/matches/{id}/accuracy returns 404 for a locally saved match", async () => {
    const emptyStats = {
      totalGames: 0,
      ratedGames: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      winRate: 0,
      averageAccuracy: null,
      reviewedGames: 0,
    };

    window.localStorage.setItem(
      "open-chess:auth-session",
      JSON.stringify({
        token: "jwt-upsert-fallback",
        user: {
          id: "u-upsert",
          username: "Botvinnik",
          createdAt: "2026-12-04T10:00:00Z",
          stats: emptyStats,
        },
      }),
    );

    let failFirstCreate = true;
    const serverMatches = new Map<string, SavedMatch>();
    const calls: string[] = [];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";

      if (url.endsWith("/api/matches/sync") && method === "POST") {
        return new Response(JSON.stringify({ matches: [], stats: emptyStats }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      if (url.endsWith("/api/matches") && method === "POST") {
        calls.push("POST:/api/matches");
        if (failFirstCreate) {
          failFirstCreate = false;
          throw new TypeError("Failed to fetch");
        }
        const match = JSON.parse(String(init?.body)) as SavedMatch;
        serverMatches.set(match.id, match);
        return new Response(
          JSON.stringify({
            match,
            stats: {
              ...emptyStats,
              totalGames: 1,
              ratedGames: 1,
              wins: 1,
              winRate: 100,
              averageAccuracy: match.accuracy?.white ?? null,
              reviewedGames: match.accuracy?.white != null ? 1 : 0,
            },
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        );
      }

      if (url.endsWith("/api/matches/m-404-heal/accuracy") && method === "PATCH") {
        calls.push("PATCH:/api/matches/m-404-heal/accuracy");
        if (!serverMatches.has("m-404-heal")) {
          return new Response(JSON.stringify({ error: "Partida não encontrada." }), {
            status: 404,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(JSON.stringify({ match: serverMatches.get("m-404-heal"), stats: emptyStats }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      throw new Error(`Unexpected request: ${method} ${url}`);
    });

    const api = createApiClient({ baseUrl: "http://localhost:8080", fetchFn: fetchMock });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <AuthProvider apiClient={api}>{children}</AuthProvider>
    );
    const { result } = renderHook(() => useAuth(), { wrapper });

    await waitFor(() => {
      expect(result.current.syncStatus).toBe("synced");
    });

    // Initial match save fails transiently (match exists locally but not on server)
    act(() => {
      result.current.recordMatch({ ...sampleMatch("m-404-heal"), accuracy: null });
    });

    await waitFor(() => {
      expect(result.current.syncStatus).toBe("offline");
    });

    // Later, review computes accuracy -> known unsynced match skips doomed 404 PATCH and upserts directly via POST /api/matches
    act(() => {
      result.current.recordMatchAccuracy("m-404-heal", { white: 89.4, black: 76.2 });
    });

    await waitFor(() => {
      expect(serverMatches.has("m-404-heal")).toBe(true);
    });

    expect(serverMatches.get("m-404-heal")?.accuracy).toEqual({ white: 89.4, black: 76.2 });
    expect(result.current.authError).toBeNull();
    expect(result.current.stats.averageAccuracy).toBe(89.4);
    expect(calls).toEqual([
      "POST:/api/matches",
      "POST:/api/matches",
    ]);
  });

  it("heals via POST /api/matches upsert if PATCH /api/matches/{id}/accuracy unexpectedly returns 404", async () => {
    const emptyStats = {
      totalGames: 0,
      ratedGames: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      winRate: 0,
      averageAccuracy: null,
      reviewedGames: 0,
    };

    saveMatchToHistory({ ...sampleMatch("m-server-missing"), accuracy: null });
    window.localStorage.setItem(
      "open-chess:auth-session",
      JSON.stringify({
        token: "jwt-unexpected-404",
        user: {
          id: "u-unexpected-404",
          username: "Smyslov",
          createdAt: "2026-12-04T10:00:00Z",
          stats: emptyStats,
        },
      }),
    );

    const calls: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";

      if (url.endsWith("/api/matches/sync") && method === "POST") {
        return new Response(
          JSON.stringify({
            matches: [sampleMatch("m-server-missing")],
            stats: { ...emptyStats, totalGames: 1, ratedGames: 1, wins: 1, winRate: 100 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/api/matches/m-server-missing/accuracy") && method === "PATCH") {
        calls.push("PATCH");
        return new Response(JSON.stringify({ error: "Partida não encontrada." }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.endsWith("/api/matches") && method === "POST") {
        calls.push("POST");
        const match = JSON.parse(String(init?.body)) as SavedMatch;
        return new Response(
          JSON.stringify({
            match,
            stats: {
              ...emptyStats,
              totalGames: 1,
              ratedGames: 1,
              wins: 1,
              winRate: 100,
              averageAccuracy: match.accuracy?.white ?? null,
              reviewedGames: 1,
            },
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        );
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });

    const api = createApiClient({ baseUrl: "http://localhost:8080", fetchFn: fetchMock });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <AuthProvider apiClient={api}>{children}</AuthProvider>
    );
    const { result } = renderHook(() => useAuth(), { wrapper });

    await waitFor(() => {
      expect(result.current.syncStatus).toBe("synced");
    });

    act(() => {
      result.current.recordMatchAccuracy("m-server-missing", { white: 95.0, black: 80.0 });
    });

    await waitFor(() => {
      expect(calls).toEqual(["PATCH", "POST"]);
    });
    expect(result.current.authError).toBeNull();
  });

  it("skips PATCH /api/matches/{id}/accuracy when the match no longer exists locally", async () => {
    const emptyStats = {
      totalGames: 0,
      ratedGames: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      winRate: 0,
      averageAccuracy: null,
      reviewedGames: 0,
    };

    window.localStorage.setItem(
      "open-chess:auth-session",
      JSON.stringify({
        token: "jwt-skip-missing",
        user: {
          id: "u-skip",
          username: "Tal",
          createdAt: "2026-12-04T10:00:00Z",
          stats: emptyStats,
        },
      }),
    );

    const patchCalls: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";

      if (url.endsWith("/api/matches/sync") && method === "POST") {
        return new Response(JSON.stringify({ matches: [], stats: emptyStats }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (method === "PATCH") {
        patchCalls.push(url);
        return new Response(JSON.stringify({ error: "Partida não encontrada." }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        });
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });

    const api = createApiClient({ baseUrl: "http://localhost:8080", fetchFn: fetchMock });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <AuthProvider apiClient={api}>{children}</AuthProvider>
    );
    const { result } = renderHook(() => useAuth(), { wrapper });

    await waitFor(() => {
      expect(result.current.syncStatus).toBe("synced");
    });

    act(() => {
      result.current.recordMatchAccuracy("nonexistent-match", { white: 90, black: 80 });
    });

    await new Promise((r) => setTimeout(r, 30));
    expect(patchCalls).toHaveLength(0);
    expect(result.current.syncStatus).toBe("synced");
    expect(result.current.authError).toBeNull();
  });
});
