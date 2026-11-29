import { Chess, type Color } from "chess.js";
import { describe, expect, it } from "vitest";
import type { UciMove } from "../bot/types";
import { normalizeFenKey } from "./analysisEngine";
import {
  ALL_CLASSIFICATIONS,
  CLASSIFICATION_META,
  classifyGameMove,
  evalToWinPercentWhite,
  summarizeReview,
} from "./classification";
import { lookupOpening } from "./openingBook";
import type { PositionEvaluation, PvLine } from "./types";

function makeEval(
  fen: string,
  opts: {
    cpWhite?: number | null;
    mateWhite?: number | null;
    bestMove?: UciMove | null;
    secondLineCpWhite?: number | null;
    terminal?: "checkmate" | "draw" | null;
    winner?: Color | null;
  },
): PositionEvaluation {
  const chess = new Chess(fen);
  const lines: PvLine[] = [];
  if (opts.bestMove) {
    lines.push({
      multipv: 1,
      depth: 14,
      cpWhite: opts.cpWhite ?? null,
      mateWhite: opts.mateWhite ?? null,
      pv: [opts.bestMove],
    });
  }
  if (opts.secondLineCpWhite !== undefined) {
    lines.push({
      multipv: 2,
      depth: 14,
      cpWhite: opts.secondLineCpWhite,
      mateWhite: null,
      pv: [],
    });
  }
  return {
    fenKey: normalizeFenKey(fen),
    turn: chess.turn(),
    terminal: opts.terminal ?? null,
    winner: opts.winner ?? null,
    bestMove: opts.bestMove ?? null,
    cpWhite: opts.cpWhite ?? null,
    mateWhite: opts.mateWhite ?? null,
    lines,
  };
}

describe("Opening book & win probability math", () => {
  it("recognizes classic openings in Portuguese up to ply 12", () => {
    const g = new Chess();
    g.move("e4");
    g.move("e5");
    g.move("Nf3");
    g.move("Nc6");
    g.move("Bb5");
    expect(lookupOpening(g.fen(), 5)).toBe("Ruy López");

    const sicilian = new Chess();
    sicilian.move("e4");
    sicilian.move("c5");
    expect(lookupOpening(sicilian.fen(), 2)).toBe("Defesa Siciliana");
    expect(lookupOpening(sicilian.fen(), 20)).toBeNull();
  });

  it("maps centipawn, forced mate, and checkmate evaluations monotonically to [0, 100]", () => {
    expect(evalToWinPercentWhite({ cpWhite: 0, mateWhite: null, terminal: null, winner: null })).toBeCloseTo(50, 1);
    const upPawn = evalToWinPercentWhite({ cpWhite: 100, mateWhite: null, terminal: null, winner: null });
    const upRook = evalToWinPercentWhite({ cpWhite: 500, mateWhite: null, terminal: null, winner: null });
    expect(upPawn).toBeGreaterThan(55);
    expect(upRook).toBeGreaterThan(upPawn);
    expect(evalToWinPercentWhite({ cpWhite: null, mateWhite: 2, terminal: null, winner: null })).toBeGreaterThan(99);
    expect(evalToWinPercentWhite({ cpWhite: null, mateWhite: -2, terminal: null, winner: null })).toBeLessThan(1);
    expect(evalToWinPercentWhite({ cpWhite: null, mateWhite: 0, terminal: "checkmate", winner: "w" })).toBe(100);
    expect(evalToWinPercentWhite({ cpWhite: null, mateWhite: 0, terminal: "checkmate", winner: "b" })).toBe(0);
  });
});

describe("10-Tier Chess.com Move Classifier & Coach Comments", () => {
  it("exposes all 10 Portuguese Chess.com labels including Capivara, Grande lance, Teórico, and Chance perdida without em dashes", () => {
    expect(ALL_CLASSIFICATIONS).toHaveLength(10);
    expect(CLASSIFICATION_META.brilliant.label).toBe("Brilhante");
    expect(CLASSIFICATION_META.great.label).toBe("Grande lance");
    expect(CLASSIFICATION_META.best.label).toBe("Melhor");
    expect(CLASSIFICATION_META.excellent.label).toBe("Excelente");
    expect(CLASSIFICATION_META.good.label).toBe("Bom");
    expect(CLASSIFICATION_META.book.label).toBe("Teórico");
    expect(CLASSIFICATION_META.inaccuracy.label).toBe("Imprecisão");
    expect(CLASSIFICATION_META.mistake.label).toBe("Erro");
    expect(CLASSIFICATION_META.miss.label).toBe("Chance perdida");
    expect(CLASSIFICATION_META.blunder.label).toBe("Capivara");

    for (const key of ALL_CLASSIFICATIONS) {
      expect(CLASSIFICATION_META[key].label).not.toContain("—");
    }
  });

  it("classifies opening moves as book (Teórico) with opening name", () => {
    const g = new Chess();
    g.move("e4");
    g.move("e5");
    g.move("Nf3");
    g.move("Nc6");
    const fenBefore = g.fen();
    const move = g.move("Bc4");
    const fenAfter = g.fen();

    const reviewed = classifyGameMove({
      ply: 5,
      fenBefore,
      fenAfter,
      move,
      evalBefore: makeEval(fenBefore, { cpWhite: 30, bestMove: { from: "f1", to: "b5" } }),
      evalAfter: makeEval(fenAfter, { cpWhite: 25, bestMove: { from: "g8", to: "f6" } }),
    });

    expect(reviewed.classification).toBe("book");
    expect(reviewed.accuracy).toBe(100);
    expect(reviewed.openingName).toBe("Abertura Italiana");
    expect(reviewed.comment).toContain("Abertura Italiana");
  });

  it("classifies a sound piece sacrifice as brilliant (Brilhante)", () => {
    // Classic Greek Gift setup: White plays Bxh7+ sacrificing a bishop (3) for a pawn (1) where Kxh7 is legal
    const fenBefore = "r1bq1rk1/ppp2ppp/2np4/2b1p3/2B1P1n1/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 4 8";
    const g = new Chess(fenBefore);
    const move = g.move({ from: "c4", to: "f7" }); // Bxf7+! Rxf7 leaves 3-for-1 sacrifice
    const fenAfter = g.fen();

    const reviewed = classifyGameMove({
      ply: 15,
      fenBefore,
      fenAfter,
      move,
      evalBefore: makeEval(fenBefore, {
        cpWhite: 180,
        bestMove: { from: "c4", to: "f7" },
        secondLineCpWhite: 20,
      }),
      evalAfter: makeEval(fenAfter, {
        cpWhite: 195,
        bestMove: { from: "f8", to: "f7" },
      }),
    });

    expect(reviewed.classification).toBe("brilliant");
    expect(reviewed.comment.toLowerCase()).toContain("sacrifício");
    expect(reviewed.comment).not.toContain("—");
  });

  it("classifies a critical only-move (large MultiPV gap, no sacrifice) as great (Grande lance)", () => {
    const fenBefore = "r2q1rk1/ppp2ppp/2n5/3pP3/3P4/2P2N2/PP3PPP/R1BQ1RK1 w - - 0 10";
    const g = new Chess(fenBefore);
    const move = g.move("Re1");
    const fenAfter = g.fen();

    const reviewed = classifyGameMove({
      ply: 19,
      fenBefore,
      fenAfter,
      move,
      evalBefore: makeEval(fenBefore, {
        cpWhite: 65,
        bestMove: { from: "f1", to: "e1" },
        secondLineCpWhite: -260,
      }),
      evalAfter: makeEval(fenAfter, {
        cpWhite: 60,
        bestMove: { from: "c8", to: "g4" },
      }),
    });

    expect(reviewed.classification).toBe("great");
    expect(reviewed.comment).toContain("Grande lance");

    // Also classifies finding the ONLY forced mate (when already ahead on cp so win% gap < 15) as great
    const defendedMateFen = "5rk1/5ppp/8/8/8/8/4RPPP/4R1K1 w - - 0 20";
    const gDefMate = new Chess(defendedMateFen);
    const mDefMate = gDefMate.move("Re8");
    const mateReviewed = classifyGameMove({
      ply: 39,
      fenBefore: defendedMateFen,
      fenAfter: gDefMate.fen(),
      move: mDefMate,
      evalBefore: makeEval(defendedMateFen, {
        mateWhite: 2,
        bestMove: { from: "e2", to: "e8" },
        secondLineCpWhite: 520,
      }),
      evalAfter: makeEval(gDefMate.fen(), {
        mateWhite: 1,
        bestMove: { from: "f8", to: "e8" },
      }),
    });
    expect(mateReviewed.classification).toBe("great");
  });

  it("classifies best, excellent, good, inaccuracy, and mistake across progressive win-loss tiers", () => {
    const fenBefore = "r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3";
    const gBest = new Chess(fenBefore);
    const mBest = gBest.move("Nc3");
    expect(
      classifyGameMove({
        ply: 17,
        fenBefore,
        fenAfter: gBest.fen(),
        move: mBest,
        evalBefore: makeEval(fenBefore, { cpWhite: 40, bestMove: { from: "b1", to: "c3" }, secondLineCpWhite: 32 }),
        evalAfter: makeEval(gBest.fen(), { cpWhite: 40, bestMove: { from: "g8", to: "f6" } }),
      }).classification,
    ).toBe("best");

    const gExc = new Chess(fenBefore);
    const mExc = gExc.move("d3");
    expect(
      classifyGameMove({
        ply: 17,
        fenBefore,
        fenAfter: gExc.fen(),
        move: mExc,
        evalBefore: makeEval(fenBefore, { cpWhite: 45, bestMove: { from: "f1", to: "b5" }, secondLineCpWhite: 35 }),
        evalAfter: makeEval(gExc.fen(), { cpWhite: 18, bestMove: { from: "g8", to: "f6" } }),
      }).classification,
    ).toBe("excellent");

    const gGood = new Chess(fenBefore);
    const mGood = gGood.move("Be2");
    expect(
      classifyGameMove({
        ply: 17,
        fenBefore,
        fenAfter: gGood.fen(),
        move: mGood,
        evalBefore: makeEval(fenBefore, { cpWhite: 60, bestMove: { from: "f1", to: "b5" }, secondLineCpWhite: 40 }),
        evalAfter: makeEval(gGood.fen(), { cpWhite: -10, bestMove: { from: "g8", to: "f6" } }),
      }).classification,
    ).toBe("good");

    const gInacc = new Chess(fenBefore);
    const mInacc = gInacc.move("a3");
    expect(
      classifyGameMove({
        ply: 17,
        fenBefore,
        fenAfter: gInacc.fen(),
        move: mInacc,
        evalBefore: makeEval(fenBefore, { cpWhite: 80, bestMove: { from: "f1", to: "b5" } }),
        evalAfter: makeEval(gInacc.fen(), { cpWhite: -55, bestMove: { from: "g8", to: "f6" } }),
      }).classification,
    ).toBe("inaccuracy");

    const gMistake = new Chess(fenBefore);
    const mMistake = gMistake.move("h4");
    expect(
      classifyGameMove({
        ply: 17,
        fenBefore,
        fenAfter: gMistake.fen(),
        move: mMistake,
        evalBefore: makeEval(fenBefore, { cpWhite: 90, bestMove: { from: "f1", to: "b5" } }),
        evalAfter: makeEval(gMistake.fen(), { cpWhite: -145, bestMove: { from: "g8", to: "f6" } }),
      }).classification,
    ).toBe("mistake");
  });

  it("classifies failing to punish an opponent's blunder or missed mate as miss (Chance perdida)", () => {
    // White has mate in 2 with Qxf7+, plays h3 instead while staying slightly better (+60 cp)
    const fenBefore = "r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4";
    const g = new Chess(fenBefore);
    const move = g.move("h3");
    const fenAfter = g.fen();

    const reviewed = classifyGameMove({
      ply: 17,
      fenBefore,
      fenAfter,
      move,
      evalBefore: makeEval(fenBefore, {
        mateWhite: 1,
        bestMove: { from: "h5", to: "f7" },
      }),
      evalAfter: makeEval(fenAfter, {
        cpWhite: 40,
        bestMove: { from: "g7", to: "g6" },
      }),
    });

    expect(reviewed.classification).toBe("miss");
    expect(reviewed.comment).toContain("Existia mate");
    expect(reviewed.comment).toContain("Qxf7#");
  });

  it("classifies hanging a queen or allowing forced mate as blunder (Capivara) with specific coaching phrases", () => {
    // White moves Queen to d5 where Black's f6 knight captures it undefended!
    const fenBefore = "r1bqkb1r/pppp1ppp/2n2n2/4p3/4P3/3P4/PPP2PPP/RNBQKBNR w KQkq - 1 4";
    const g = new Chess(fenBefore);
    const move = g.move("Qh5"); // wait: h5 is attacked by f6 knight (Nf6xh5)!
    const fenAfter = g.fen();

    const hungQueen = classifyGameMove({
      ply: 15,
      fenBefore,
      fenAfter,
      move,
      evalBefore: makeEval(fenBefore, { cpWhite: 25, bestMove: { from: "g1", to: "f3" } }),
      evalAfter: makeEval(fenAfter, { cpWhite: -780, bestMove: { from: "f6", to: "h5" } }),
    });

    expect(hungQueen.classification).toBe("blunder");
    expect(hungQueen.comment).toContain("dama pendurada em h5");

    // Allowing forced mate in 2
    const mateAllowed = classifyGameMove({
      ply: 15,
      fenBefore,
      fenAfter,
      move,
      evalBefore: makeEval(fenBefore, { cpWhite: 10, bestMove: { from: "g1", to: "f3" } }),
      evalAfter: makeEval(fenAfter, { mateWhite: -2, bestMove: { from: "f6", to: "h5" } }),
    });
    expect(mateAllowed.classification).toBe("blunder");
    expect(mateAllowed.comment).toContain("permite mate forçado em 2");

    // Summary aggregates White & Black accuracy and counts
    const summary = summarizeReview([hungQueen]);
    expect(summary.whiteAccuracy).not.toBeNull();
    expect(summary.blackAccuracy).toBeNull();
    expect(summary.counts.w.blunder).toBe(1);
  });
});
