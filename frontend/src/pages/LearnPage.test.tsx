import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Chess } from "chess.js";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { SoundProvider } from "../audio/SoundProvider";
import type { SoundSynthesizer } from "../audio/soundSynth";
import type { UciMove } from "../chess/bot/types";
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
});
