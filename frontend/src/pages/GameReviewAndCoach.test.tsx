import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Chess } from "chess.js";
import { describe, expect, it } from "vitest";
import { SoundProvider } from "../audio/SoundProvider";
import type { SoundCue } from "../audio/soundEvents";
import type { SoundSynthesizer } from "../audio/soundSynth";
import type { BotEngine, ChooseMoveRequest, UciMove } from "../chess/bot/types";
import { normalizeFenKey } from "../chess/review/analysisEngine";
import type { AnalysisEngine, EvaluateRequest, PositionEvaluation } from "../chess/review/types";
import BoardPage from "./BoardPage";

class FakeSynth implements SoundSynthesizer {
  readonly played: SoundCue[] = [];
  play(cue: SoundCue): void {
    this.played.push(cue);
  }
  dispose(): void {}
}

class UiAnalysisEngine implements AnalysisEngine {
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

class QueueBotEngine implements BotEngine {
  moves: UciMove[] = [];
  chooseMove(_req: ChooseMoveRequest): Promise<UciMove> {
    const m = this.moves.shift() ?? { from: "e7", to: "e5" };
    return Promise.resolve(m);
  }
  newGame(): void {}
  cancel(): void {}
  dispose(): void {}
}

function clickMove(from: string, to: string) {
  fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${from},`, "i") }), {
    detail: 0,
  });
  fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${to},`, "i") }), {
    detail: 0,
  });
}

describe("Game Review & Coach Bot UI (#14, #15, #17)", () => {
  it("unlocks Revisar partida only after game end, renders badges/arrows/accuracy/eval bar, navigates plies with sound, and exits cleanly", async () => {
    const user = userEvent.setup();
    const synth = new FakeSynth();
    const analysis = new UiAnalysisEngine();

    // Prepare positions for 1. e4 e5 2. Bc4 Nf6 3. Qh5?? (hangs Queen on h5)
    const sim = new Chess();
    analysis.setScore(sim.fen(), 25, { from: "e2", to: "e4" });
    sim.move("e4");
    analysis.setScore(sim.fen(), 25, { from: "e7", to: "e5" });
    sim.move("e5");
    analysis.setScore(sim.fen(), 30, { from: "g1", to: "f3" });
    sim.move("Bc4");
    analysis.setScore(sim.fen(), 25, { from: "g8", to: "f6" });
    sim.move("Nf6");
    analysis.setScore(sim.fen(), 25, { from: "d2", to: "d3" });
    sim.move("Qh5");
    analysis.setScore(sim.fen(), -820, { from: "f6", to: "h5" });

    render(
      <SoundProvider synth={synth}>
        <BoardPage
          gameOptions={{
            analysisEngineFactory: () => analysis,
            analysisMovetimeMs: 5,
            minBotMoveMs: 0,
          }}
        />
      </SoundProvider>,
    );

    await user.click(screen.getByRole("radio", { name: /2 jogadores/i }));
    await user.click(screen.getByRole("button", { name: /Iniciar partida/i }));

    // Mid-match: Revisar partida must be hidden
    clickMove("e2", "e4");
    expect(screen.queryByRole("button", { name: /Revisar partida/i })).not.toBeInTheDocument();

    clickMove("e7", "e5");
    clickMove("f1", "c4");
    clickMove("g8", "f6");
    clickMove("d1", "h5");

    // Resign to end match
    await user.click(screen.getByRole("button", { name: "Desistir" }));
    await user.click(screen.getByRole("button", { name: /Confirmar desistência\?/i }));

    // Now Revisar partida is visible!
    const reviewBtn = screen.getByRole("button", { name: /Revisar partida/i });
    await user.click(reviewBtn);

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: /Revisão da partida/i })).toBeInTheDocument();
    });

    // Accuracy summary & breakdown counts visible
    expect(screen.getAllByText(/Precisão/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Capivara/i).length).toBeGreaterThan(0);
    expect(screen.getAllByLabelText(/Avaliação da posição/i).length).toBeGreaterThan(0);

    // Currently at ply 5 (Qh5??): board shows destination badge on h5 + best-move arrow (d2->d3) + hung queen phrase
    const boardBadge = screen.getByTestId("board-move-badge");
    expect(boardBadge).toHaveAttribute("data-square", "h5");
    expect(boardBadge).toHaveAttribute("data-classification", "blunder");
    expect(screen.getByTestId("best-move-arrow")).toBeInTheDocument();
    expect(screen.getByText(/dama pendurada em h5/i)).toBeInTheDocument();

    // Spy on scrollIntoView to verify active move auto-scrolls in GameReviewPanel (Spec §6.5)
    const scrollCalls: ScrollIntoViewOptions[] = [];
    const origScroll = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = function (arg?: boolean | ScrollIntoViewOptions) {
      scrollCalls.push(typeof arg === "object" && arg !== null ? arg : {});
    };

    try {
      // Navigate to start (|<), then step forward (>) and verify sound plays + active move scrolls into view!
      synth.played.length = 0;
      await user.click(screen.getByRole("button", { name: /Início da partida/i }));
      expect(screen.queryByTestId("board-move-badge")).not.toBeInTheDocument();

      scrollCalls.length = 0;
      await user.click(screen.getByRole("button", { name: /Próximo lance/i }));
      expect(screen.getByTestId("board-move-badge")).toHaveAttribute("data-square", "e4");
      expect(synth.played).toContain("move-self");
      expect(scrollCalls.length).toBeGreaterThan(0);

      // Keyboard ArrowRight advances to ply 2 (e5)
      await user.keyboard("{ArrowRight}");
      expect(screen.getByTestId("board-move-badge")).toHaveAttribute("data-square", "e5");

      // "Próximo erro" jumps forward to ply 5 (h5 blunder) AND plays move sound
      synth.played.length = 0;
      await user.click(screen.getByRole("button", { name: /Próximo erro/i }));
      expect(screen.getByTestId("board-move-badge")).toHaveAttribute("data-square", "h5");
      expect(synth.played).toContain("move-self");

      // Flipping board mirrors arrow polygon coordinates cleanly (Review Focus #4)
      const arrowBeforeFlip = screen
        .getByTestId("best-move-arrow")
        .querySelector("polygon")
        ?.getAttribute("points");
      await user.click(screen.getByRole("button", { name: /Virar tabuleiro/i }));
      const arrowAfterFlip = screen
        .getByTestId("best-move-arrow")
        .querySelector("polygon")
        ?.getAttribute("points");
      expect(arrowBeforeFlip).toBeTruthy();
      expect(arrowAfterFlip).not.toBe(arrowBeforeFlip);

      // Escape key exits review and returns to post-game view (R-26 / R-32)
      await user.keyboard("{Escape}");
      expect(screen.queryByRole("heading", { name: /Revisão da partida/i })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Revisar partida/i })).toBeInTheDocument();
    } finally {
      HTMLElement.prototype.scrollIntoView = origScroll;
    }
  });

  it("supports live Bot treinador mode with real-time badges, coaching phrases, best-move arrow toggle, and Tentar outro lance", async () => {
    const user = userEvent.setup();
    const analysis = new UiAnalysisEngine();
    const bot = new QueueBotEngine();
    bot.moves = [
      { from: "g8", to: "f6" },
      { from: "f6", to: "h5" },
      { from: "b8", to: "c6" },
    ];

    const sim = new Chess();
    analysis.setScore(sim.fen(), 20, { from: "e2", to: "e4" });
    sim.move("e4");
    analysis.setScore(sim.fen(), 25, { from: "g8", to: "f6" });
    sim.move("Nf6");
    analysis.setScore(sim.fen(), 30, { from: "b1", to: "c3" });
    const beforeBlunder = sim.fen();
    sim.move("Qh5"); // blunder
    analysis.setScore(sim.fen(), -820, { from: "f6", to: "h5" });
    sim.move("Nxh5");
    analysis.setScore(sim.fen(), -820, { from: "b1", to: "c3" });

    // Also script the retry line: 2. Nc3
    const retrySim = new Chess(beforeBlunder);
    retrySim.move("Nc3");
    analysis.setScore(retrySim.fen(), 30, { from: "b8", to: "c6" });

    render(
      <BoardPage
        gameOptions={{
          engineFactory: () => bot,
          analysisEngineFactory: () => analysis,
          analysisMovetimeMs: 5,
          minBotMoveMs: 0,
        }}
      />,
    );

    const coachSwitch = screen.getByRole("switch", { name: /Jogar contra o bot treinador/i });
    expect(coachSwitch).toHaveAttribute("aria-checked", "false");
    await user.click(coachSwitch);
    expect(coachSwitch).toHaveAttribute("aria-checked", "true");

    await user.click(screen.getByRole("button", { name: /Iniciar partida/i }));
    expect(screen.getByText(/Bot treinador/i)).toBeInTheDocument();
    expect(screen.getAllByLabelText(/Avaliação da posição/i).length).toBeGreaterThan(0);

    // Play 1. e4 (bot plays 1... Nf6)
    clickMove("e2", "e4");
    await waitFor(() => {
      expect(screen.getByText("Nf6")).toBeInTheDocument();
    });

    // Play blunder 2. Qh5?? (bot plays 2... Nxh5)
    clickMove("d1", "h5");
    await waitFor(() => {
      const coachRegion = screen.getByRole("region", { name: /Treinador/i });
      expect(within(coachRegion).getByText(/Capivara/i)).toBeInTheDocument();
      expect(within(coachRegion).getByText(/dama pendurada em h5/i)).toBeInTheDocument();
    });

    // Best move arrow starts hidden in Coach mode until requested
    expect(screen.queryByTestId("best-move-arrow")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Ver melhor lance/i }));
    expect(screen.getByTestId("best-move-arrow")).toBeInTheDocument();

    // Click "Tentar outro lance" -> undoes Nxh5 and Qh5, allowing 2. Nc3!
    await user.click(screen.getByRole("button", { name: /Tentar outro lance/i }));
    expect(screen.queryByText("Qh5")).not.toBeInTheDocument();

    clickMove("b1", "c3");
    await waitFor(() => {
      const coachRegion = screen.getByRole("region", { name: /Treinador/i });
      expect(within(coachRegion).getByText("Melhor")).toBeInTheDocument();
      expect(within(coachRegion).getByText("Melhor lance da posição.")).toBeInTheDocument();
    });
  });

  it("exercises Anterior, Fim, Mostrar/Ocultar seta, move-list jump, Cancelar revisão, error recovery, and Nova partida", async () => {
    const user = userEvent.setup();
    let shouldFailOnce = true;
    let delayMs = 60;
    const baseAnalysis = new UiAnalysisEngine();

    const controlledAnalysis: AnalysisEngine = {
      evaluatePosition(req: EvaluateRequest): Promise<PositionEvaluation> {
        if (shouldFailOnce) {
          shouldFailOnce = false;
          return Promise.reject(new Error("Falha simulada no Stockfish."));
        }
        return new Promise((resolve, reject) => {
          const t = setTimeout(() => {
            baseAnalysis.evaluatePosition(req).then(resolve, reject);
          }, delayMs);
          req.signal?.addEventListener(
            "abort",
            () => {
              clearTimeout(t);
              const err = new Error("Análise cancelada.");
              err.name = "AbortError";
              reject(err);
            },
            { once: true },
          );
        });
      },
      clearCache() {},
      dispose() {},
    };

    const sim = new Chess();
    baseAnalysis.setScore(sim.fen(), 25, { from: "e2", to: "e4" });
    sim.move("e4");
    baseAnalysis.setScore(sim.fen(), 25, { from: "e7", to: "e5" });
    sim.move("e5");
    baseAnalysis.setScore(sim.fen(), 45, { from: "g1", to: "f3" });
    sim.move("h3");

    render(
      <BoardPage
        gameOptions={{
          analysisEngineFactory: () => controlledAnalysis,
          analysisMovetimeMs: 5,
          minBotMoveMs: 0,
        }}
      />,
    );

    await user.click(screen.getByRole("radio", { name: /2 jogadores/i }));
    await user.click(screen.getByRole("button", { name: /Iniciar partida/i }));
    clickMove("e2", "e4");
    clickMove("e7", "e5");
    clickMove("h2", "h3");

    await user.click(screen.getByRole("button", { name: "Desistir" }));
    await user.click(screen.getByRole("button", { name: /Confirmar desistência\?/i }));

    await user.click(screen.getByRole("button", { name: /Revisar partida/i }));
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/Falha simulada no Stockfish/i);
    });

    await user.click(screen.getByRole("button", { name: /Tentar novamente/i }));
    const cancelBtn = await screen.findByRole("button", { name: /Cancelar revisão/i });
    await user.click(cancelBtn);
    expect(screen.queryByRole("heading", { name: /Revisão da partida/i })).not.toBeInTheDocument();

    delayMs = 0;
    await user.click(screen.getByRole("button", { name: /Revisar partida/i }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Lance anterior/i })).toBeInTheDocument();
    });

    expect(screen.getByTestId("best-move-arrow")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Ocultar seta/i }));
    expect(screen.queryByTestId("best-move-arrow")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Mostrar seta/i }));
    expect(screen.getByTestId("best-move-arrow")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Lance anterior/i }));
    expect(screen.getByTestId("board-move-badge")).toHaveAttribute("data-square", "e5");

    const e4Btn = screen.getByRole("button", { name: /e4$/i });
    await user.click(e4Btn);
    expect(e4Btn).toHaveAttribute("aria-current", "step");
    expect(screen.getByTestId("board-move-badge")).toHaveAttribute("data-square", "e4");

    await user.click(screen.getByRole("button", { name: /Fim da partida/i }));
    expect(screen.getByTestId("board-move-badge")).toHaveAttribute("data-square", "h3");

    await user.click(screen.getByRole("button", { name: /Nova partida/i }));
    expect(screen.getByRole("heading", { name: /Configurar partida/i })).toBeInTheDocument();
  });

  it("keeps CoachCard visible with Tentar outro lance when player blunders into checkmate against Coach Bot", async () => {
    const user = userEvent.setup();
    const analysis = new UiAnalysisEngine();
    const bot = new QueueBotEngine();
    bot.moves = [
      { from: "e7", to: "e5" },
      { from: "d8", to: "h4" },
    ];

    const sim = new Chess();
    analysis.setScore(sim.fen(), 20, { from: "e2", to: "e4" });
    sim.move("f3");
    analysis.setScore(sim.fen(), -50, { from: "e7", to: "e5" });
    sim.move("e5");
    analysis.setScore(sim.fen(), -40, { from: "e2", to: "e4" });
    sim.move("g4");
    analysis.setScore(sim.fen(), -1500, { from: "d8", to: "h4" });

    render(
      <BoardPage
        gameOptions={{
          engineFactory: () => bot,
          analysisEngineFactory: () => analysis,
          analysisMovetimeMs: 5,
          minBotMoveMs: 0,
        }}
      />,
    );

    await user.click(screen.getByRole("switch", { name: /Jogar contra o bot treinador/i }));
    await user.click(screen.getByRole("button", { name: /Iniciar partida/i }));

    clickMove("f2", "f3");
    await waitFor(() => expect(screen.getByText("e5")).toBeInTheDocument());

    clickMove("g2", "g4");
    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(/Xeque-mate/i);
      const coachRegion = screen.getByRole("region", { name: /Treinador/i });
      expect(within(coachRegion).getByRole("button", { name: /Tentar outro lance/i })).toBeEnabled();
    });

    await user.click(screen.getByRole("button", { name: /Tentar outro lance/i }));
    expect(screen.getByRole("status")).toHaveTextContent(/Vez das brancas/i);
  });
});
