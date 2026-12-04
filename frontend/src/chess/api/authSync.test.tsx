import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { saveMatchToHistory, type SavedMatch } from "../matchHistory";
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
});
