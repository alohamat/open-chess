import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Chess } from "chess.js";
import { MemoryRouter, Route, Routes, Link } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SoundProvider } from "../audio/SoundProvider";
import BoardPage from "../pages/BoardPage";
import { AuthProvider } from "./api/AuthProvider";
import { useAuth } from "./api/authContext";
import { createApiClient, type ApiClient } from "./api/client";
import { BoardProvider } from "./BoardProvider";
import { useBoardContext } from "./boardContext";
import { CoachSettingsProvider } from "./CoachSettingsProvider";
import { normalizeFenKey } from "./review/analysisEngine";
import type { AnalysisEngine, EvaluateRequest, PositionEvaluation } from "./review/types";
import type { UseChessGameOptions } from "./types";

function SyncStatusBadge() {
  const { syncStatus } = useAuth();
  return <div data-testid="sync-status">{syncStatus}</div>;
}

function TestApp({
  apiClient,
  gameOptions,
}: {
  apiClient?: ApiClient;
  gameOptions?: UseChessGameOptions;
}) {
  return (
    <MemoryRouter initialEntries={["/"]}>
      <SoundProvider>
        <CoachSettingsProvider>
          <AuthProvider apiClient={apiClient}>
            <BoardProvider gameOptions={gameOptions}>
              <SyncStatusBadge />
              <nav>
                <Link to="/">Tabuleiro</Link>
                <Link to="/other">Outra aba</Link>
              </nav>
              <Routes>
                <Route path="/" element={<BoardPage />} />
                <Route path="/other" element={<div>Outra página</div>} />
              </Routes>
            </BoardProvider>
          </AuthProvider>
        </CoachSettingsProvider>
      </SoundProvider>
    </MemoryRouter>
  );
}

describe("BoardProvider", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("preserves board state when switching routes and returning to BoardPage", async () => {
    const user = userEvent.setup();
    render(<TestApp />);

    // Start a 2-player local match so no Stockfish worker is needed
    await user.click(screen.getByText(/2 jogadores/i));
    await user.click(screen.getByRole("button", { name: /iniciar partida/i }));

    // Make 1. e4
    await user.click(screen.getByRole("button", { name: /^e2,/i }));
    await user.click(screen.getByRole("button", { name: /^e4,/i }));
    expect(screen.getByText(/Vez das Pretas/i)).toBeInTheDocument();

    // Switch to another tab
    await user.click(screen.getByRole("link", { name: "Outra aba" }));
    expect(screen.getByText("Outra página")).toBeInTheDocument();

    // Switch back to BoardPage
    await user.click(screen.getByRole("link", { name: "Tabuleiro" }));

    // Board state is preserved (still Black's turn, setup is not reopened)
    expect(screen.getByText(/Vez das Pretas/i)).toBeInTheDocument();
  });

  it("persists and restores current match from localStorage across full reload", async () => {
    const user = userEvent.setup();
    render(<TestApp />);

    await user.click(screen.getByText(/2 jogadores/i));
    await user.click(screen.getByRole("button", { name: /iniciar partida/i }));
    await user.click(screen.getByRole("button", { name: /^e2,/i }));
    await user.click(screen.getByRole("button", { name: /^e4,/i }));
    expect(screen.getByText(/Vez das Pretas/i)).toBeInTheDocument();

    // Simulate F5 / full page reload
    cleanup();
    render(<TestApp />);

    expect(screen.getByText(/Vez das Pretas/i)).toBeInTheDocument();
  });

  it("sends a single POST /api/matches on match completion without spurious PATCH accuracy or offline status (#27)", async () => {
    const user = userEvent.setup();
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

    localStorage.setItem(
      "open-chess:auth-session",
      JSON.stringify({
        token: "jwt-race",
        user: {
          id: "u-race",
          username: "Alekhine",
          createdAt: "2026-12-04T10:00:00Z",
          stats: emptyStats,
        },
      }),
    );

    const requests: Array<{ method: string; url: string; body: unknown }> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      requests.push({ method, url, body });

      if (url.endsWith("/api/auth/refresh") && method === "POST") {
        return new Response(
          JSON.stringify({
            token: "jwt-reload-ended-refreshed",
            user: {
              id: "u-reload-ended",
              username: "RookCommander",
              createdAt: "2026-12-04T10:00:00Z",
              stats: emptyStats,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/api/matches/sync") && method === "POST") {
        return new Response(JSON.stringify({ matches: [], stats: emptyStats }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.endsWith("/api/matches") && method === "POST") {
        return new Response(
          JSON.stringify({
            match: body,
            stats: { ...emptyStats, totalGames: 1 },
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/accuracy") && method === "PATCH") {
        return new Response(JSON.stringify({ error: "Partida não encontrada." }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        });
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });

    const api = createApiClient({ baseUrl: "http://localhost:8080", fetchFn: fetchMock });
    render(<TestApp apiClient={api} />);

    await waitFor(() => {
      expect(screen.getByTestId("sync-status")).toHaveTextContent("synced");
    });

    // Play Fool's Mate in 2-player local mode (no review accuracy computed)
    await user.click(screen.getByText(/2 jogadores/i));
    await user.click(screen.getByRole("button", { name: /iniciar partida/i }));
    await user.click(screen.getByRole("button", { name: /^f2,/i }));
    await user.click(screen.getByRole("button", { name: /^f3,/i }));
    await user.click(screen.getByRole("button", { name: /^e7,/i }));
    await user.click(screen.getByRole("button", { name: /^e5,/i }));
    await user.click(screen.getByRole("button", { name: /^g2,/i }));
    await user.click(screen.getByRole("button", { name: /^g4,/i }));
    await user.click(screen.getByRole("button", { name: /^d8,/i }));
    await user.click(screen.getByRole("button", { name: /^h4,/i }));

    await waitFor(() => {
      expect(requests.some((r) => r.method === "POST" && r.url.endsWith("/api/matches"))).toBe(
        true,
      );
    });

    const postRequests = requests.filter(
      (r) => r.method === "POST" && r.url.endsWith("/api/matches"),
    );
    const patchRequests = requests.filter(
      (r) => r.method === "PATCH" && r.url.includes("/accuracy"),
    );

    expect(postRequests).toHaveLength(1);
    expect((postRequests[0].body as { accuracy: unknown }).accuracy).toBeNull();
    expect(patchRequests).toHaveLength(0);
    expect(screen.getByTestId("sync-status")).toHaveTextContent("synced");
  });

  it("isolates 100ms clock ticks from BoardContext so consumers do not re-render at 10 Hz (#30)", () => {
    vi.useFakeTimers();
    try {
      const contextRenderSpy = vi.fn();

      function ContextObserver() {
        useBoardContext();
        contextRenderSpy();
        return null;
      }

      render(
        <MemoryRouter initialEntries={["/"]}>
          <SoundProvider>
            <CoachSettingsProvider>
              <AuthProvider>
                <BoardProvider>
                  <ContextObserver />
                  <BoardPage />
                </BoardProvider>
              </AuthProvider>
            </CoachSettingsProvider>
          </SoundProvider>
        </MemoryRouter>,
      );

      // Select 2-player local mode and 5+0 Blitz clock, then start the match
      fireEvent.click(screen.getByText(/2 jogadores/i));
      fireEvent.click(screen.getByRole("button", { name: "5+0" }));
      fireEvent.click(screen.getByRole("button", { name: /iniciar partida/i }));

      expect(screen.getByLabelText(/Relógio brancas: 05:00/i)).toBeInTheDocument();

      contextRenderSpy.mockClear();

      // Advance 3 seconds (30 clock ticks at 100 ms)
      act(() => {
        vi.advanceTimersByTime(3_000);
      });

      // Clock UI updated to 04:57 while BoardContext triggered zero re-renders
      expect(screen.getByLabelText(/Relógio brancas: 04:57/i)).toBeInTheDocument();
      expect(contextRenderSpy).toHaveBeenCalledTimes(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("sends PATCH /api/matches/{id}/accuracy only once after post-game review finishes instead of per ply", async () => {
    const user = userEvent.setup();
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

    localStorage.setItem(
      "open-chess:auth-session",
      JSON.stringify({
        token: "jwt-review-once",
        user: {
          id: "u-review-once",
          username: "Fischer",
          createdAt: "2026-12-04T10:00:00Z",
          stats: emptyStats,
        },
      }),
    );

    const patchCalls: Array<{ url: string; body: unknown }> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : null;

      if (url.endsWith("/api/auth/refresh") && method === "POST") {
        return new Response(
          JSON.stringify({
            token: "jwt-reload-ended-refreshed",
            user: {
              id: "u-reload-ended",
              username: "RookCommander",
              createdAt: "2026-12-04T10:00:00Z",
              stats: emptyStats,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/api/matches/sync") && method === "POST") {
        return new Response(JSON.stringify({ matches: [], stats: emptyStats }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.endsWith("/api/matches") && method === "POST") {
        return new Response(
          JSON.stringify({
            match: body,
            stats: { ...emptyStats, totalGames: 1 },
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/accuracy") && method === "PATCH") {
        patchCalls.push({ url, body });
        return new Response(
          JSON.stringify({
            match: { id: "m", accuracy: body },
            stats: { ...emptyStats, totalGames: 1, averageAccuracy: 90, reviewedGames: 1 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });

    // Stepped analysis engine so React renders between plies and exposes per-ply PATCH spam
    let evalCounter = 0;
    const steppedAnalysis: AnalysisEngine = {
      evaluatePosition(req: EvaluateRequest): Promise<PositionEvaluation> {
        evalCounter += 1;
        const cpShift = evalCounter * 25;
        return new Promise((resolve) => {
          setTimeout(() => {
            const chess = new Chess(req.fen);
            const fenKey = normalizeFenKey(req.fen);
            if (chess.isCheckmate()) {
              resolve({
                fenKey,
                turn: chess.turn(),
                terminal: "checkmate",
                winner: chess.turn() === "w" ? "b" : "w",
                bestMove: null,
                cpWhite: null,
                mateWhite: 0,
                lines: [],
              });
              return;
            }
            const firstLegal = chess.moves({ verbose: true })[0];
            const bestMove = firstLegal ? { from: firstLegal.from, to: firstLegal.to } : null;
            resolve({
              fenKey,
              turn: chess.turn(),
              terminal: null,
              winner: null,
              bestMove,
              cpWhite: cpShift,
              mateWhite: null,
              lines: bestMove
                ? [{ multipv: 1, depth: 10, cpWhite: cpShift, mateWhite: null, pv: [bestMove] }]
                : [],
            });
          }, 10);
        });
      },
      clearCache() {},
      dispose() {},
    };

    const api = createApiClient({ baseUrl: "http://localhost:8080", fetchFn: fetchMock });
    render(
      <TestApp
        apiClient={api}
        gameOptions={{
          analysisEngineFactory: () => steppedAnalysis,
          analysisMovetimeMs: 5,
          minBotMoveMs: 0,
        }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("sync-status")).toHaveTextContent("synced");
    });

    // Play Fool's Mate (4 plies)
    await user.click(screen.getByText(/2 jogadores/i));
    await user.click(screen.getByRole("button", { name: /iniciar partida/i }));
    await user.click(screen.getByRole("button", { name: /^f2,/i }));
    await user.click(screen.getByRole("button", { name: /^f3,/i }));
    await user.click(screen.getByRole("button", { name: /^e7,/i }));
    await user.click(screen.getByRole("button", { name: /^e5,/i }));
    await user.click(screen.getByRole("button", { name: /^g2,/i }));
    await user.click(screen.getByRole("button", { name: /^g4,/i }));
    await user.click(screen.getByRole("button", { name: /^d8,/i }));
    await user.click(screen.getByRole("button", { name: /^h4,/i }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Revisar partida/i })).toBeInTheDocument();
    });

    await user.click(screen.getByRole("button", { name: /Revisar partida/i }));

    // Wait for full review to finish
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Lance anterior/i })).toBeInTheDocument();
    });

    await waitFor(() => {
      expect(patchCalls).toHaveLength(1);
    });
  });

  it("does not re-POST or background-PATCH an already-finished Coach match restored from localStorage on reload", async () => {
    const user = userEvent.setup();
    const emptyStats = {
      totalGames: 1,
      ratedGames: 1,
      wins: 0,
      draws: 0,
      losses: 1,
      winRate: 0,
      averageAccuracy: 72,
      reviewedGames: 1,
    };

    localStorage.setItem(
      "open-chess:auth-session",
      JSON.stringify({
        token: "jwt-reload-ended",
        user: {
          id: "u-reload-ended",
          username: "RookCommander",
          createdAt: "2026-12-04T10:00:00Z",
          stats: emptyStats,
        },
      }),
    );

    const requests: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      requests.push(`${method} ${new URL(url).pathname}`);

      if (url.endsWith("/api/auth/refresh") && method === "POST") {
        return new Response(
          JSON.stringify({
            token: "jwt-reload-ended-refreshed",
            user: {
              id: "u-reload-ended",
              username: "RookCommander",
              createdAt: "2026-12-04T10:00:00Z",
              stats: emptyStats,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/api/matches/sync") && method === "POST") {
        return new Response(
          JSON.stringify({
            matches: JSON.parse(String(init?.body)).matches,
            stats: emptyStats,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/api/matches") && method === "POST") {
        return new Response(
          JSON.stringify({
            match: JSON.parse(String(init?.body)),
            stats: emptyStats,
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/accuracy") && method === "PATCH") {
        return new Response(JSON.stringify({ error: "Partida não encontrada." }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        });
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });

    const quickAnalysis: AnalysisEngine = {
      evaluatePosition(req: EvaluateRequest): Promise<PositionEvaluation> {
        const chess = new Chess(req.fen);
        const fenKey = normalizeFenKey(req.fen);
        const firstLegal = chess.moves({ verbose: true })[0];
        const bestMove = firstLegal ? { from: firstLegal.from, to: firstLegal.to } : null;
        return Promise.resolve({
          fenKey,
          turn: chess.turn(),
          terminal: chess.isCheckmate() ? "checkmate" : null,
          winner: chess.isCheckmate() ? (chess.turn() === "w" ? "b" : "w") : null,
          bestMove,
          cpWhite: chess.isCheckmate() ? null : 20,
          mateWhite: chess.isCheckmate() ? 0 : null,
          lines: bestMove
            ? [{ multipv: 1, depth: 8, cpWhite: 20, mateWhite: null, pv: [bestMove] }]
            : [],
        });
      },
      clearCache() {},
      dispose() {},
    };

    const api = createApiClient({ baseUrl: "http://localhost:8080", fetchFn: fetchMock });

    // Session 1: finish a Coach-mode match by resigning after 1. e4
    render(
      <TestApp
        apiClient={api}
        gameOptions={{
          persistMatch: true,
          analysisEngineFactory: () => quickAnalysis,
          analysisMovetimeMs: 5,
          minBotMoveMs: 0,
          engineFactory: () => ({
            chooseMove: () => Promise.resolve({ from: "e7", to: "e5" }),
            newGame() {},
            cancel() {},
            dispose() {},
          }),
        }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("sync-status")).toHaveTextContent("synced");
    });

    await user.click(screen.getByRole("switch", { name: /Jogar contra o bot treinador/i }));
    await user.click(screen.getByRole("button", { name: /iniciar partida/i }));
    await user.click(screen.getByRole("button", { name: /^e2,/i }));
    await user.click(screen.getByRole("button", { name: /^e4,/i }));
    await waitFor(() => {
      expect(screen.getByText("e5")).toBeInTheDocument();
    });
    await user.click(screen.getByRole("button", { name: "Desistir" }));
    await user.click(screen.getByRole("button", { name: /Confirmar desistência\?/i }));

    await waitFor(() => {
      expect(requests).toContain("POST /api/matches");
    });

    // Session 2: Simulate full browser reload with the finished Coach match in open-chess:current-match
    cleanup();
    requests.length = 0;

    render(
      <TestApp
        apiClient={api}
        gameOptions={{
          persistMatch: true,
          analysisEngineFactory: () => quickAnalysis,
          analysisMovetimeMs: 5,
          minBotMoveMs: 0,
        }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("sync-status")).toHaveTextContent("synced");
    });

    // Give background effects time to fire if buggy
    await new Promise((r) => setTimeout(r, 60));

    // Reload must ONLY refresh session + call POST /api/matches/sync — ZERO duplicate POST /api/matches and ZERO PATCH /accuracy!
    expect(requests).toEqual(["POST /api/auth/refresh", "POST /api/matches/sync"]);
  });
});
