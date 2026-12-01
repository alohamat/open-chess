import { Chess } from "chess.js";
import { describe, expect, it } from "vitest";
import { normalizeFenKey } from "./analysisEngine";
import { buildCoachComment } from "./coachComments";
import type { PositionEvaluation } from "./types";

function makeEval(fen: string, cpWhite: number, bestMove?: { from: string; to: string }): PositionEvaluation {
  const c = new Chess(fen);
  return {
    fenKey: normalizeFenKey(fen),
    turn: c.turn(),
    terminal: c.isCheckmate() ? "checkmate" : c.isDraw() ? "draw" : null,
    winner: c.isCheckmate() ? (c.turn() === "w" ? "b" : "w") : null,
    bestMove: bestMove ? { from: bestMove.from as never, to: bestMove.to as never } : null,
    cpWhite: c.isCheckmate() ? null : cpWhite,
    mateWhite: null,
    lines: [],
  };
}

describe("buildCoachComment rich tactical & positional phrases", () => {
  it("mentions castling context on good/best castling moves", () => {
    const g = new Chess("r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4");
    const fenBefore = g.fen();
    const move = g.move("O-O");
    const fenAfter = g.fen();

    const comment = buildCoachComment({
      classification: "best",
      moverColor: "w",
      fenBefore,
      fenAfter,
      move,
      evalBefore: makeEval(fenBefore, 20),
      evalAfter: makeEval(fenAfter, 25),
      bestMove: null,
      bestMoveSan: null,
      openingName: null,
    });

    expect(comment).toMatch(/roque curto/i);
  });

  it("detects double attack (fork) on two valuable targets", () => {
    // Knight on d4 jumps to c6, forking Rook on a7 and Bishop on e7
    const g = new Chess("4k3/r3b3/8/8/3N4/8/8/4K3 w - - 0 1");
    const fenBefore = g.fen();
    const move = g.move("Nc6");
    const fenAfter = g.fen();

    const comment = buildCoachComment({
      classification: "best",
      moverColor: "w",
      fenBefore,
      fenAfter,
      move,
      evalBefore: makeEval(fenBefore, 100),
      evalAfter: makeEval(fenAfter, 550),
      bestMove: null,
      bestMoveSan: null,
      openingName: null,
    });

    expect(comment).toMatch(/ataque duplo/i);
  });

  it("includes best move tactical hint when a blunder hangs a piece", () => {
    const g = new Chess();
    g.move("e4");
    g.move("e5");
    g.move("Bc4");
    g.move("Nf6");
    const fenBefore = g.fen();
    const move = g.move("Qh5");
    const fenAfter = g.fen();

    const comment = buildCoachComment({
      classification: "blunder",
      moverColor: "w",
      fenBefore,
      fenAfter,
      move,
      evalBefore: makeEval(fenBefore, 25, { from: "d2", to: "d3" }),
      evalAfter: makeEval(fenAfter, -820),
      bestMove: { from: "d2", to: "d3" },
      bestMoveSan: "d3",
      openingName: null,
    });

    expect(comment).toMatch(/dama pendurada em h5/i);
    expect(comment).toMatch(/d3/);
  });
});
