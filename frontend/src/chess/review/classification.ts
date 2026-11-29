import { Chess, type Color, type Move } from "chess.js";
import type { UciMove } from "../bot/types";
import {
  buildCoachComment,
  detectHungPiece,
  detectMissedAdvantageousCapture,
  detectSoundSacrifice,
  evalEquivalentCpForColor,
  moverMateCount,
} from "./coachComments";
import { lookupOpening } from "./openingBook";
import type {
  ClassificationMeta,
  MatchReviewSummary,
  MoveClassification,
  PositionEvaluation,
  ReviewedPly,
} from "./types";

export const ALL_CLASSIFICATIONS: MoveClassification[] = [
  "brilliant",
  "great",
  "best",
  "excellent",
  "good",
  "book",
  "inaccuracy",
  "mistake",
  "miss",
  "blunder",
];

export const CLASSIFICATION_META: Record<MoveClassification, ClassificationMeta> = {
  brilliant: { id: "brilliant", label: "Brilhante", shortSymbol: "!!" },
  great: { id: "great", label: "Grande lance", shortSymbol: "!" },
  best: { id: "best", label: "Melhor", shortSymbol: "★" },
  excellent: { id: "excellent", label: "Excelente", shortSymbol: "✓" },
  good: { id: "good", label: "Bom", shortSymbol: "ok" },
  book: { id: "book", label: "Teórico", shortSymbol: "📖" },
  inaccuracy: { id: "inaccuracy", label: "Imprecisão", shortSymbol: "?!" },
  mistake: { id: "mistake", label: "Erro", shortSymbol: "?" },
  miss: { id: "miss", label: "Chance perdida", shortSymbol: "✖" },
  blunder: { id: "blunder", label: "Capivara", shortSymbol: "??" },
};

export interface BadgeVisualSpec {
  bg: string;
  fg: string;
  squareTint: string;
  emphatic?: boolean;
}

// Vivid Chess.com-inspired palette with WCAG AA/AAA foreground contrast (>= 4.52:1 on every tier).
export const BADGE_VISUALS: Record<MoveClassification, BadgeVisualSpec> = {
  brilliant: {
    bg: "#22c7be",
    fg: "#06211f",
    squareTint: "rgba(34, 199, 190, 0.48)",
    emphatic: true,
  },
  great: {
    bg: "#2563eb",
    fg: "#ffffff",
    squareTint: "rgba(37, 99, 235, 0.42)",
    emphatic: true,
  },
  best: {
    bg: "#1f8838",
    fg: "#ffffff",
    squareTint: "rgba(31, 136, 56, 0.38)",
  },
  excellent: {
    bg: "#76c843",
    fg: "#102606",
    squareTint: "rgba(118, 200, 67, 0.38)",
  },
  good: {
    bg: "#88b382",
    fg: "#112110",
    squareTint: "rgba(136, 179, 130, 0.36)",
  },
  book: {
    bg: "#bf8749",
    fg: "#1c1005",
    squareTint: "rgba(191, 135, 73, 0.38)",
  },
  inaccuracy: {
    bg: "#f7c631",
    fg: "#1f1503",
    squareTint: "rgba(247, 198, 49, 0.46)",
  },
  mistake: {
    bg: "#f5821f",
    fg: "#1c0d02",
    squareTint: "rgba(245, 130, 31, 0.48)",
    emphatic: true,
  },
  miss: {
    bg: "#de3f2a",
    fg: "#ffffff",
    squareTint: "rgba(222, 63, 42, 0.46)",
    emphatic: true,
  },
  blunder: {
    bg: "#d91e18",
    fg: "#ffffff",
    squareTint: "rgba(217, 30, 24, 0.52)",
    emphatic: true,
  },
};

export function evalToWinPercentWhite(
  ev: Pick<PositionEvaluation, "cpWhite" | "mateWhite" | "terminal" | "winner">,
): number {
  if (ev.terminal === "checkmate") {
    return ev.winner === "w" ? 100 : 0;
  }
  if (ev.terminal === "draw") {
    return 50;
  }
  if (ev.mateWhite !== null) {
    const dist = Math.max(1, Math.abs(ev.mateWhite));
    if (ev.mateWhite > 0) {
      return Math.max(99.2, 99.9 - Math.min(0.7, (dist - 1) * 0.06));
    }
    if (ev.mateWhite < 0) {
      return Math.min(0.8, 0.1 + Math.min(0.7, (dist - 1) * 0.06));
    }
  }
  const cp = Math.max(-1500, Math.min(1500, ev.cpWhite ?? 0));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

export function formatEvaluationScore(ev: PositionEvaluation | null): string {
  if (!ev) return "0.0";
  if (ev.terminal === "checkmate") {
    return ev.winner === "w" ? "1-0" : "0-1";
  }
  if (ev.terminal === "draw") {
    return "1/2";
  }
  if (ev.mateWhite !== null) {
    return ev.mateWhite > 0 ? `M${ev.mateWhite}` : `-M${Math.abs(ev.mateWhite)}`;
  }
  const pawns = (ev.cpWhite ?? 0) / 100;
  if (Math.abs(pawns) < 0.05) return "0.0";
  return `${pawns > 0 ? "+" : ""}${pawns.toFixed(1)}`;
}

function winPercentForColor(winWhite: number, color: Color): number {
  return color === "w" ? winWhite : 100 - winWhite;
}

function uciMoveMatchesPlayed(uci: UciMove | null, move: Move): boolean {
  if (!uci) return false;
  return (
    uci.from === move.from &&
    uci.to === move.to &&
    (uci.promotion ?? undefined) === (move.promotion ?? undefined)
  );
}

function uciToSan(fenBefore: string, uci: UciMove | null): string | null {
  if (!uci) return null;
  try {
    const chess = new Chess(fenBefore);
    const m = chess.move({ from: uci.from, to: uci.to, promotion: uci.promotion });
    return m ? m.san : null;
  } catch {
    return null;
  }
}

function computeMoveAccuracy(winLoss: number, classification: MoveClassification): number {
  if (classification === "book") return 100;
  const raw = 103.1668 * Math.exp(-0.04354 * Math.max(0, winLoss)) - 3.1669;
  const clamped = Math.max(0, Math.min(100, raw));
  if (
    classification === "brilliant" ||
    classification === "great" ||
    classification === "best"
  ) {
    return Math.max(98.5, Math.round(clamped * 10) / 10);
  }
  return Math.round(clamped * 10) / 10;
}

/**
 * Chess.com-style Expected Points + Tactical Context move classifier.
 */
export function classifyGameMove(params: {
  ply: number;
  fenBefore: string;
  fenAfter: string;
  move: Move;
  evalBefore: PositionEvaluation;
  evalAfter: PositionEvaluation;
  prevReviewedPly?: ReviewedPly | null;
}): ReviewedPly {
  const { ply, fenBefore, fenAfter, move, evalBefore, evalAfter, prevReviewedPly } = params;
  const mover = move.color;

  const winBeforeWhite = evalToWinPercentWhite(evalBefore);
  const winAfterWhite = evalToWinPercentWhite(evalAfter);
  const winBeforeMover = winPercentForColor(winBeforeWhite, mover);
  const winAfterMover = winPercentForColor(winAfterWhite, mover);
  const winLoss = Math.max(0, winBeforeMover - winAfterMover);

  const cpBeforeMover = evalEquivalentCpForColor(evalBefore, mover);
  const cpAfterMover = evalEquivalentCpForColor(evalAfter, mover);
  const cpLoss = Math.max(0, cpBeforeMover - cpAfterMover);

  const bestMove = evalBefore.bestMove;
  const isEngineBest = uciMoveMatchesPlayed(bestMove, move);
  const bestMoveSan = isEngineBest ? move.san : uciToSan(fenBefore, bestMove);
  const openingName = lookupOpening(fenAfter, ply);

  const mateBefore = moverMateCount(evalBefore, mover);
  const mateAfter = moverMateCount(evalAfter, mover);
  const allowedNewMate =
    mateAfter !== null && mateAfter < 0 && (mateBefore === null || mateBefore >= 0);
  const missedForcedMate =
    mateBefore !== null &&
    mateBefore > 0 &&
    mateBefore <= 7 &&
    evalAfter.terminal !== "checkmate" &&
    (mateAfter === null || mateAfter <= 0);

  let secondLineWinMover: number | null = null;
  let secondLineHasForcedMate = false;
  if (evalBefore.lines.length >= 2) {
    const line2 = evalBefore.lines[1];
    const line2White = evalToWinPercentWhite({
      cpWhite: line2.cpWhite,
      mateWhite: line2.mateWhite,
      terminal: null,
      winner: null,
    });
    secondLineWinMover = winPercentForColor(line2White, mover);
    if (line2.mateWhite !== null) {
      const m2 = mover === "w" ? line2.mateWhite : -line2.mateWhite;
      secondLineHasForcedMate = m2 > 0;
    }
  }

  const exclusiveForcedMateFound =
    mateBefore !== null &&
    mateBefore >= 2 &&
    !secondLineHasForcedMate &&
    mateAfter !== null &&
    mateAfter > 0;

  const opponentJustErrored =
    !!prevReviewedPly &&
    (prevReviewedPly.classification === "inaccuracy" ||
      prevReviewedPly.classification === "mistake" ||
      prevReviewedPly.classification === "miss" ||
      prevReviewedPly.classification === "blunder");

  const multiPvGap =
    secondLineWinMover !== null ? winBeforeMover - secondLineWinMover : 0;

  const isCriticalTurnaround =
    opponentJustErrored &&
    winBeforeMover >= 58 &&
    secondLineWinMover !== null &&
    multiPvGap >= 8;

  const missedAdvantageousCapture =
    !isEngineBest && detectMissedAdvantageousCapture(fenBefore, bestMove) !== null;

  const hungPieceAfter =
    winLoss >= 8.0 ? detectHungPiece(fenAfter, mover, move) !== null : false;

  let classification: MoveClassification;

  if (openingName && winLoss <= 5.5 && !allowedNewMate) {
    classification = "book";
  } else if (
    evalAfter.terminal !== "checkmate" &&
    (isEngineBest || winLoss <= 2.2) &&
    winAfterMover >= 44 &&
    winBeforeMover <= 91 &&
    detectSoundSacrifice({
      fenBefore,
      fenAfter,
      moverColor: mover,
      playedMove: move,
      evalBefore,
      evalAfter,
    })
  ) {
    classification = "brilliant";
  } else if (
    evalAfter.terminal !== "checkmate" &&
    (isEngineBest || winLoss <= 1.8) &&
    winAfterMover >= 34 &&
    (multiPvGap >= 12 || exclusiveForcedMateFound || isCriticalTurnaround)
  ) {
    classification = "great";
  } else if (
    evalAfter.terminal === "checkmate" ||
    isEngineBest ||
    (winLoss <= 1.0 && !allowedNewMate && !missedForcedMate)
  ) {
    classification = "best";
  } else if (winLoss <= 3.0 && !allowedNewMate && !missedForcedMate) {
    classification = "excellent";
  } else if (winLoss <= 6.8 && !allowedNewMate && !missedForcedMate) {
    classification = "good";
  } else if (
    !allowedNewMate &&
    winAfterMover >= 30 &&
    (missedForcedMate ||
      (opponentJustErrored && winBeforeMover >= 60 && winLoss >= 9.0) ||
      (missedAdvantageousCapture && winLoss >= 9.5 && winAfterMover >= 38))
  ) {
    classification = "miss";
  } else if (
    allowedNewMate ||
    winLoss > 22.0 ||
    (winBeforeMover >= 42 && winAfterMover <= 16) ||
    (winBeforeMover >= 18 && cpLoss >= 280 && winLoss >= 12.0 && hungPieceAfter)
  ) {
    classification = "blunder";
  } else if (
    winLoss <= 13.0 &&
    !(winBeforeMover >= 22 && cpLoss >= 190 && winLoss >= 9.5)
  ) {
    classification = "inaccuracy";
  } else {
    classification = "mistake";
  }

  const accuracy = computeMoveAccuracy(winLoss, classification);
  const comment = buildCoachComment({
    classification,
    moverColor: mover,
    fenBefore,
    fenAfter,
    move,
    evalBefore,
    evalAfter,
    bestMove: isEngineBest ? null : bestMove,
    bestMoveSan: isEngineBest ? null : bestMoveSan,
    openingName,
  });

  return {
    ply,
    color: mover,
    san: move.san,
    from: move.from,
    to: move.to,
    fenBefore,
    fenAfter,
    classification,
    accuracy,
    winBeforeWhite,
    winAfterWhite,
    evalBefore,
    evalAfter,
    bestMove: isEngineBest ? null : bestMove,
    bestMoveSan: isEngineBest ? null : bestMoveSan,
    openingName,
    comment,
  };
}

function emptyCounts(): Record<MoveClassification, number> {
  return {
    brilliant: 0,
    great: 0,
    best: 0,
    excellent: 0,
    good: 0,
    book: 0,
    inaccuracy: 0,
    mistake: 0,
    miss: 0,
    blunder: 0,
  };
}

function computeSideAccuracy(items: ReviewedPly[]): number | null {
  if (items.length === 0) return null;
  let weightedSum = 0;
  let weightTotal = 0;
  let harmonicInvSum = 0;

  for (const item of items) {
    const swing = Math.abs(item.winBeforeWhite - item.winAfterWhite);
    const weight = Math.max(0.5, Math.min(6, 0.8 + swing * 0.12));
    weightedSum += item.accuracy * weight;
    weightTotal += weight;
    harmonicInvSum += 1 / Math.max(10, item.accuracy);
  }

  const weightedMean = weightedSum / weightTotal;
  const harmonicMean = items.length / harmonicInvSum;
  const blended = 0.65 * weightedMean + 0.35 * harmonicMean;
  return Math.max(0, Math.min(100, Math.round(blended * 10) / 10));
}

export function summarizeReview(plies: ReviewedPly[]): MatchReviewSummary {
  const counts = {
    w: emptyCounts(),
    b: emptyCounts(),
  };
  const whitePlies: ReviewedPly[] = [];
  const blackPlies: ReviewedPly[] = [];
  let openingName: string | null = null;

  for (const item of plies) {
    counts[item.color][item.classification] += 1;
    if (item.openingName) {
      openingName = item.openingName;
    }
    if (item.color === "w") {
      whitePlies.push(item);
    } else {
      blackPlies.push(item);
    }
  }

  return {
    whiteAccuracy: computeSideAccuracy(whitePlies),
    blackAccuracy: computeSideAccuracy(blackPlies),
    counts,
    openingName,
  };
}
