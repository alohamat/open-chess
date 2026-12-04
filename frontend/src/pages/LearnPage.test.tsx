import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Chess } from "chess.js";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { SoundProvider } from "../audio/SoundProvider";
import type { SoundSynthesizer } from "../audio/soundSynth";
import { AuthProvider } from "../chess/api/AuthProvider";
import { createApiClient } from "../chess/api/client";
import type { UciMove } from "../chess/bot/types";
import { readMatchHistory, saveMatchToHistory } from "../chess/matchHistory";
import { normalizeFenKey } from "../chess/review/analysisEngine";
import type { AnalysisEngine, EvaluateRequest, PositionEvaluation } from "../chess/review/types";
import LearnPage from "./LearnPage";

class SilentSynth implements SoundSynthesizer {
  play(): void {}
  dispose(): void {}
}

class StubAnalysisEngine implements AnalysisEngine {
  private scores = new Map<string, { cpWhite: number; bestMove?: UciMove }>();

  setScore(fen: string, cpWhite: number, bestMove?: UciMove) {
    this.scores.set(normalizeFenKey(fen), { cpWhite, bestMove });
  }

  evaluatePosition(req: EvaluateRequest): Promise<PositionEvaluation> {
    const chess = new Chess(req.fen);
    const fenKey = normalizeFenKey(req.fen);
    if (chess.isCheckmate()) {
      return Promise.resolve({
        fenKey,
        turn: chess.turn(),
        terminal: "checkmate",
        winner: chess.turn() === "w" ? "b" : "w",
        bestMove: null,
        cpWhite: null,
        mateWhite: 0,
        lines: [],
      });
    }
    const entry = this.scores.get(fenKey);
    const firstLegal = chess.moves({ verbose: true })[0];
    const bestMove =
      entry?.bestMove ?? (firstLegal ? { from: firstLegal.from, to: firstLegal.to } : null);
    const cpWhite = entry?.cpWhite ?? 20;
    return Promise.resolve({
      fenKey,
      turn: chess.turn(),
      terminal: null,
      winner: null,
      bestMove,
      cpWhite,
      mateWhite: null,
      lines: bestMove
        ? [{ multipv: 1, depth: 12, cpWhite, mateWhite: null, pv: [bestMove] }]
        : [],
    });
  }

  clearCache(): void {}
  dispose(): void {}
}

describe("LearnPage (Aprender - PGN import & Coach review)", () => {
  it("validates invalid PGN and reviews imported PGN with Coach + exports PGN", async () => {
    const user = userEvent.setup();
    const analysis = new StubAnalysisEngine();

    render(
      <MemoryRouter>
        <SoundProvider synth={new SilentSynth()}>
          <LearnPage analysisEngineFactory={() => analysis} analysisMovetimeMs={5} />
        </SoundProvider>
      </MemoryRouter>,
    );

    expect(screen.getByRole("heading", { name: /Aprender/i })).toBeInTheDocument();

    // Switch to PGN Review tab
    await user.click(screen.getByRole("tab", { name: /Revisar PGN/i }));

    // Empty submit shows alert
    await user.click(screen.getByRole("button", { name: /Revisar com o Coach/i }));
    expect(screen.getByRole("alert")).toHaveTextContent(/cole ou selecione/i);

    // Load sample PGN and start review
    await user.click(screen.getByRole("button", { name: /Carregar exemplo/i }));
    await user.click(screen.getByRole("button", { name: /Revisar com o Coach/i }));

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: /Revisão da partida/i })).toBeInTheDocument();
    });

    expect(screen.getByText(/Brancas vs Pretas/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Precisão/i).length).toBeGreaterThan(0);

    // Export PGN button works cleanly
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => "blob:mock-pgn");
    URL.revokeObjectURL = vi.fn();
    try {
      await user.click(screen.getByRole("button", { name: /Exportar PGN/i }));
      expect(screen.getByText(/PGN exportado!/i)).toBeInTheDocument();
    } finally {
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
    }

    // Can return to import another PGN
    await user.click(screen.getByRole("button", { name: /Importar PGN/i }));
    expect(screen.getByRole("heading", { name: /Importar PGN para revisão/i })).toBeInTheDocument();
  });

  it("browses categorized puzzles, gives wrong-move/hint feedback, solves interactively, and replays solutions", async () => {
    window.localStorage.clear();
    const user = userEvent.setup();

    render(
      <MemoryRouter>
        <SoundProvider synth={new SilentSynth()}>
          <LearnPage />
        </SoundProvider>
      </MemoryRouter>,
    );

    expect(screen.getByRole("tab", { name: /Quebra-cabeças e Treino/i })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getAllByText(/CC0 1\.0/i).length).toBeGreaterThan(0);

    // Filter by theme: Mate em 1
    await user.selectOptions(screen.getByLabelText(/Filtrar por tema/i), "mate-in-1");
    expect(screen.getByRole("heading", { name: /Mate do corredor/i })).toBeInTheDocument();

    // Play an incorrect legal move (Ra1 -> a2)
    await user.click(screen.getByRole("button", { name: /a1, torre brancas/i }));
    await user.click(screen.getByRole("button", { name: /a2/i }));
    expect(screen.getByRole("alert")).toHaveTextContent(/Lance incorreto/i);

    // Request a hint
    await user.click(screen.getByRole("button", { name: /^Dica$/i }));
    expect(screen.getByText(/Dica:/i)).toBeInTheDocument();

    // Play the winning move (Ra1 is still selected after wrong move -> click a8)
    await user.click(screen.getByRole("button", { name: /a8/i }));
    expect(screen.getByRole("status")).toHaveTextContent(/Exercício resolvido/i);
    expect(screen.getByText(/Explicação:/i)).toBeInTheDocument();
    expect(screen.getByText(/Resolvidos: 1\//i)).toBeInTheDocument();

    // Switch to Mate em 2 and test Ver solução + replay controls
    await user.selectOptions(screen.getByLabelText(/Filtrar por tema/i), "mate-in-2");
    expect(screen.getByRole("heading", { name: /Mate de Anastasia/i })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Ver solução/i }));
    expect(screen.getByText(/Lance 3 \/ 3/i)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /^Anterior$/i }));
    expect(screen.getByText(/Lance 2 \/ 3/i)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /^Avançar$/i }));
    expect(screen.getByText(/Lance 3 \/ 3/i)).toBeInTheDocument();
  });

  it("persists reviewed match accuracy back to match history and backend when opened from ProfilePage (#23)", async () => {
    window.localStorage.clear();
    saveMatchToHistory({
      id: "saved-m1",
      playedAt: "2026-12-04T14:00:00.000Z",
      mode: "bot",
      opponentLabel: "Stockfish (1320 Elo)",
      playerColor: "w",
      whiteName: "Tal",
      blackName: "Stockfish",
      result: "1-0",
      resultReason: "Xeque-mate",
      timeControl: "5+0",
      movesCount: 4,
      accuracy: null,
      pgn: "1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0",
    });

    window.localStorage.setItem(
      "open-chess:auth-session",
      JSON.stringify({
        token: "jwt-tal",
        user: {
          id: "u-tal",
          username: "Tal",
          createdAt: "2026-12-04T12:00:00Z",
          stats: {
            totalGames: 1,
            ratedGames: 1,
            wins: 1,
            draws: 0,
            losses: 0,
            winRate: 100,
            averageAccuracy: null,
            reviewedGames: 0,
          },
        },
      }),
    );

    let patchedAccuracy: { white: number | null; black: number | null } | null = null;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/matches/sync")) {
        return new Response(
          JSON.stringify({
            matches: readMatchHistory(),
            stats: {
              totalGames: 1,
              ratedGames: 1,
              wins: 1,
              draws: 0,
              losses: 0,
              winRate: 100,
              averageAccuracy: null,
              reviewedGames: 0,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.endsWith("/api/matches/saved-m1/accuracy") && init?.method === "PATCH") {
        patchedAccuracy = JSON.parse(String(init.body));
        return new Response(
          JSON.stringify({
            match: readMatchHistory()[0],
            stats: {
              totalGames: 1,
              ratedGames: 1,
              wins: 1,
              draws: 0,
              losses: 0,
              winRate: 100,
              averageAccuracy: patchedAccuracy?.white ?? 90,
              reviewedGames: 1,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      throw new Error(`Unexpected request: ${url}`);
    });

    const api = createApiClient({ baseUrl: "http://localhost:8080", fetchFn: fetchMock });
    const analysis = new StubAnalysisEngine();

    render(
      <MemoryRouter
        initialEntries={[
          {
            pathname: "/learn",
            state: {
              matchId: "saved-m1",
              pgn: "1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0",
              playerColor: "w",
            },
          },
        ]}
      >
        <AuthProvider apiClient={api}>
          <SoundProvider synth={new SilentSynth()}>
            <LearnPage analysisEngineFactory={() => analysis} analysisMovetimeMs={5} />
          </SoundProvider>
        </AuthProvider>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(patchedAccuracy).not.toBeNull();
    });
    expect(readMatchHistory()[0]?.accuracy?.white).not.toBeNull();
  });
});
