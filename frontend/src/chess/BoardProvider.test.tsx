import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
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

function SyncStatusBadge() {
  const { syncStatus } = useAuth();
  return <div data-testid="sync-status">{syncStatus}</div>;
}

function TestApp({ apiClient }: { apiClient?: ApiClient }) {
  return (
    <MemoryRouter initialEntries={["/"]}>
      <SoundProvider>
        <CoachSettingsProvider>
          <AuthProvider apiClient={apiClient}>
            <BoardProvider>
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
});
