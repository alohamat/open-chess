import { Chess, type Color, type Move } from "chess.js";
import type { UciMove } from "../bot/types";
import { buildCoachComment, detectSoundSacrifice, moverMateCount } from "./coachComments";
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
    if (ev.mateWhite > 0) {
      return Math.max(96, 100 - Math.min(3.5, Math.abs(ev.mateWhite) * 0.15));
    }
    if (ev.mateWhite < 0) {
      return Math.min(4, Math.min(3.5, Math.abs(ev.mateWhite) * 0.15));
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
    return Math.max(98, clamped);
  }
  return Math.round(clamped * 10) / 10;
}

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
    mateBefore <= 5 &&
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
      prevReviewedPly.classification === "blunder");

  let classification: MoveClassification;

  if (openingName && winLoss <= 8.5 && !allowedNewMate) {
    classification = "book";
  } else if (
    (isEngineBest || winLoss <= 2.5) &&
    winAfterMover >= 42 &&
    winBeforeMover <= 90 &&
    detectSoundSacrifice(fenAfter, mover, move)
  ) {
    classification = "brilliant";
  } else if (
    (isEngineBest || winLoss <= 2.0) &&
    winAfterMover >= 35 &&
    secondLineWinMover !== null &&
    (winBeforeMover - secondLineWinMover >= 15 || exclusiveForcedMateFound)
  ) {
    classification = "great";
  } else if (isEngineBest || winLoss <= 1.2 || evalAfter.terminal === "checkmate") {
    classification = "best";
  } else if (winLoss <= 4.0 && !allowedNewMate) {
    classification = "excellent";
  } else if (winLoss <= 8.5 && !allowedNewMate) {
    classification = "good";
  } else if (
    !allowedNewMate &&
    winAfterMover >= 32 &&
    (missedForcedMate || (opponentJustErrored && winBeforeMover >= 65 && winLoss > 10))
  ) {
    classification = "miss";
  } else if (
    allowedNewMate ||
    winLoss > 25.0 ||
    (winBeforeMover >= 45 && winAfterMover <= 18)
  ) {
    classification = "blunder";
  } else if (winLoss <= 15.0) {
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

export function summarizeReview(plies: ReviewedPly[]): MatchReviewSummary {
  const counts = {
    w: emptyCounts(),
    b: emptyCounts(),
  };
  let wSum = 0;
  let wCount = 0;
  let bSum = 0;
  let bCount = 0;
  let openingName: string | null = null;

  for (const item of plies) {
    counts[item.color][item.classification] += 1;
    if (item.openingName) {
      openingName = item.openingName;
    }
    if (item.color === "w") {
      wSum += item.accuracy;
      wCount += 1;
    } else {
      bSum += item.accuracy;
      bCount += 1;
    }
  }

  return {
    whiteAccuracy: wCount > 0 ? Math.round((wSum / wCount) * 10) / 10 : null,
    blackAccuracy: bCount > 0 ? Math.round((bSum / bCount) * 10) / 10 : null,
    counts,
    openingName,
  };
}
