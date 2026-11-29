import { act, renderHook, waitFor } from "@testing-library/react";
import { Chess } from "chess.js";
import { describe, expect, it } from "vitest";
import type { BotEngine, ChooseMoveRequest, UciMove } from "../bot/types";
import { useChessGame } from "../useChessGame";
import { normalizeFenKey } from "./analysisEngine";
import type { AnalysisEngine, EvaluateRequest, PositionEvaluation } from "./types";
import { useGameReview } from "./useGameReview";

class ScriptedAnalysisEngine implements AnalysisEngine {
  readonly calls: EvaluateRequest[] = [];
  private scoresByFenKey = new Map<string, { cpWhite: number; bestMove?: UciMove }>();
  delayMs = 0;

  setScore(fen: string, cpWhite: number, bestMove?: UciMove) {
    this.scoresByFenKey.set(normalizeFenKey(fen), { cpWhite, bestMove });
  }

  evaluatePosition(req: EvaluateRequest): Promise<PositionEvaluation> {
    this.calls.push(req);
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
    const scripted = this.scoresByFenKey.get(fenKey);
    const firstLegal = chess.moves({ verbose: true })[0];
    const bestMove =
      scripted?.bestMove ??
      (firstLegal ? { from: firstLegal.from, to: firstLegal.to } : null);
    const cpWhite = scripted?.cpWhite ?? 20;

    return new Promise((resolve, reject) => {
      if (req.signal?.aborted) {
        const err = new Error("Análise cancelada.");
        err.name = "AbortError";
        reject(err);
        return;
      }
      const timer = setTimeout(() => {
        resolve({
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
      }, this.delayMs);
      req.signal?.addEventListener(
        "abort",
        () => {
          clearTimeout(timer);
          const err = new Error("Análise cancelada.");
          err.name = "AbortError";
          reject(err);
        },
        { once: true },
      );
    });
  }

  clearCache(): void {}
  dispose(): void {}
}

class InstantBotEngine implements BotEngine {
  nextMoves: UciMove[] = [];
  chooseMove(_req: ChooseMoveRequest): Promise<UciMove> {
    const m = this.nextMoves.shift() ?? { from: "e7", to: "e5" };
    return Promise.resolve(m);
  }
  newGame(): void {}
  cancel(): void {}
  dispose(): void {}
}

describe("useGameReview & useChessGame coachMode orchestration", () => {
  it("runs post-game batch review, reports progress, builds summary, cycles key errors, and cancels cleanly", async () => {
    const analysis = new ScriptedAnalysisEngine();

    // Build a 4-ply game with a blunder on ply 3 (Qh5?? hung to Nf6)
    const sim = new Chess();
    analysis.setScore(sim.fen(), 25, { from: "e2", to: "e4" });
    sim.move("e4");
    analysis.setScore(sim.fen(), 25, { from: "e7", to: "e5" });
    sim.move("e5");
    analysis.setScore(sim.fen(), 30, { from: "g1", to: "f3" });
    sim.move("Bc4"); // book
    analysis.setScore(sim.fen(), 25, { from: "g8", to: "f6" });
    sim.move("Nf6"); // book
    analysis.setScore(sim.fen(), 25, { from: "d2", to: "d3" });
    sim.move("Qh5"); // hangs Queen on h5 to Nxh5!
    analysis.setScore(sim.fen(), -800, { from: "f6", to: "h5" });

    const { result } = renderHook(() => {
      const chess = useChessGame({ minBotMoveMs: 0 });
      const review = useGameReview({
        history: chess.history,
        fens: chess.fens,
        coachMode: false,
        playerColor: chess.playerColor,
        engineFactory: () => analysis,
        movetimeMs: 10,
      });
      return { chess, review };
    });

    act(() => {
      result.current.chess.startMatch({ mode: "local" });
      result.current.chess.tryMove("e2", "e4");
      result.current.chess.tryMove("e7", "e5");
      result.current.chess.tryMove("f1", "c4");
      result.current.chess.tryMove("g8", "f6");
      result.current.chess.tryMove("d1", "h5");
      result.current.chess.resign();
    });

    expect(result.current.chess.fens).toHaveLength(6);
    expect(result.current.review.reviewOpen).toBe(false);

    act(() => {
      result.current.review.startReview();
    });

    await waitFor(() => {
      expect(result.current.review.reviewStatus).toBe("ready");
    });

    expect(result.current.review.reviewOpen).toBe(true);
    expect(result.current.review.progress).toEqual({ completed: 5, total: 5 });
    expect(result.current.review.reviewPly).toBe(5);
    expect(result.current.review.plies[4]?.classification).toBe("blunder");
    expect(result.current.review.summary.counts.w.blunder).toBe(1);

    // Jump to start, then jumpToNextKeyError lands directly on ply 5 (the blunder)
    act(() => {
      result.current.review.setReviewPly(0);
    });
    expect(result.current.review.reviewPly).toBe(0);

    act(() => {
      result.current.review.jumpToNextKeyError();
    });
    expect(result.current.review.reviewPly).toBe(5);

    // Cancel mid-run check
    analysis.delayMs = 80;
    act(() => {
      result.current.review.exitReview();
    });
    expect(result.current.review.reviewOpen).toBe(false);
  });

  it("evaluates moves live in Coach mode, preserves player blunder feedback across bot reply, and prunes cleanly on undo", async () => {
    const analysis = new ScriptedAnalysisEngine();
    const bot = new InstantBotEngine();
    bot.nextMoves = [
      { from: "g8", to: "f6" },
      { from: "f6", to: "h5" },
    ];

    const sim = new Chess();
    analysis.setScore(sim.fen(), 20, { from: "e2", to: "e4" });
    sim.move("e4");
    analysis.setScore(sim.fen(), 25, { from: "g8", to: "f6" });
    sim.move("Nf6");
    analysis.setScore(sim.fen(), 30, { from: "e4", to: "e5" });
    sim.move("Qh5"); // blunder on ply 3!
    analysis.setScore(sim.fen(), -820, { from: "f6", to: "h5" });
    sim.move("Nxh5");
    analysis.setScore(sim.fen(), -820, { from: "d2", to: "d4" });

    const { result } = renderHook(() => {
      const chess = useChessGame({
        engineFactory: () => bot,
        minBotMoveMs: 0,
      });
      const review = useGameReview({
        history: chess.history,
        fens: chess.fens,
        coachMode: chess.config.mode === "bot" && chess.config.coachMode,
        playerColor: chess.playerColor,
        engineFactory: () => analysis,
        movetimeMs: 5,
      });
      return { chess, review };
    });

    act(() => {
      result.current.chess.startMatch({ mode: "bot", sideChoice: "w", coachMode: true });
    });
    expect(result.current.chess.config.coachMode).toBe(true);

    // 1. e4, bot plays 1... Nf6
    await act(async () => {
      result.current.chess.tryMove("e2", "e4");
    });
    await waitFor(() => {
      expect(result.current.chess.history).toHaveLength(2);
      expect(result.current.review.plies.filter(Boolean)).toHaveLength(2);
    });

    // 2. Qh5?? (hangs Queen), bot immediately plays 2... Nxh5
    await act(async () => {
      result.current.chess.tryMove("d1", "h5");
    });
    await waitFor(() => {
      expect(result.current.chess.history).toHaveLength(4);
      expect(result.current.review.plies.filter(Boolean)).toHaveLength(4);
    });

    // Even though bot played ply 4 (Nxh5), latestCoachPly still highlights the player's ply 3 blunder!
    expect(result.current.review.latestCoachPly?.ply).toBe(3);
    expect(result.current.review.latestCoachPly?.classification).toBe("blunder");
    expect(result.current.review.latestCoachPly?.comment).toContain("dama pendurada em h5");

    // Player clicks "Tentar outro lance" -> undo() reverts plies 4 & 3, and review prunes stale plies!
    act(() => {
      result.current.chess.undo();
    });
    expect(result.current.chess.history).toHaveLength(2);
    expect(result.current.review.plies).toHaveLength(2);
    expect(result.current.review.latestCoachPly?.ply).toBe(1);
  });
});
