import { Chess, type Color, type Move, type PieceSymbol, type Square } from "chess.js";
import type { UciMove } from "../bot/types";
import type { MoveClassification, PositionEvaluation } from "./types";

export const PIECE_VALUE: Record<PieceSymbol, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 0,
};

const PIECE_PHRASE: Record<
  PieceSymbol,
  { pronoun: string; name: string; participle: string }
> = {
  p: { pronoun: "seu", name: "peão", participle: "pendurado" },
  n: { pronoun: "seu", name: "cavalo", participle: "pendurado" },
  b: { pronoun: "seu", name: "bispo", participle: "pendurado" },
  r: { pronoun: "sua", name: "torre", participle: "pendurada" },
  q: { pronoun: "sua", name: "dama", participle: "pendurada" },
  k: { pronoun: "seu", name: "rei", participle: "exposto" },
};

export interface HungPieceInfo {
  piece: PieceSymbol;
  square: Square;
  netLoss: number;
}

export function computeMaterialBalanceCp(fen: string, perspective: Color): number {
  const board = new Chess(fen).board();
  let sum = 0;
  for (const row of board) {
    for (const cell of row) {
      if (!cell || cell.type === "k") continue;
      const val = PIECE_VALUE[cell.type] * 100;
      sum += cell.color === perspective ? val : -val;
    }
  }
  return sum;
}

export function moverMateCount(ev: PositionEvaluation, moverColor: Color): number | null {
  if (ev.mateWhite === null || ev.terminal !== null) return null;
  return moverColor === "w" ? ev.mateWhite : -ev.mateWhite;
}

export function evalEquivalentCpForColor(ev: PositionEvaluation, color: Color): number {
  if (ev.terminal === "checkmate") {
    return ev.winner === color ? 1500 : -1500;
  }
  if (ev.terminal === "draw") {
    return 0;
  }
  const mate = moverMateCount(ev, color);
  if (mate !== null) {
    return mate > 0 ? 1400 - Math.min(300, Math.abs(mate) * 15) : -1400 + Math.min(300, Math.abs(mate) * 15);
  }
  const rawCp = ev.cpWhite ?? 0;
  return color === "w" ? rawCp : -rawCp;
}

export function detectHungPiece(
  fenAfter: string,
  moverColor: Color,
  playedMove: Move,
): HungPieceInfo | null {
  const after = new Chess(fenAfter);
  const oppMoves = after.moves({ verbose: true }).filter((m) => m.captured);
  if (oppMoves.length === 0) return null;

  const immediateGain = playedMove.captured ? PIECE_VALUE[playedMove.captured] : 0;
  let worst: { piece: PieceSymbol; square: Square; netLoss: number; movedSquare: boolean } | null =
    null;

  for (const cap of oppMoves) {
    const victimCell = after.get(cap.to);
    if (!victimCell || victimCell.color !== moverColor) continue;
    const victimVal = PIECE_VALUE[victimCell.type];
    if (victimVal < 3) continue;

    const attackerVal = PIECE_VALUE[cap.piece];
    const defended = after.isAttacked(cap.to, moverColor);
    const expectedLossOnSquare = defended ? victimVal - attackerVal : victimVal;
    const netLoss = expectedLossOnSquare - immediateGain;
    if (netLoss < 2) continue;

    const movedSquare = cap.to === playedMove.to;
    if (
      !worst ||
      netLoss > worst.netLoss ||
      (netLoss === worst.netLoss && movedSquare && !worst.movedSquare)
    ) {
      worst = { piece: victimCell.type, square: cap.to, netLoss, movedSquare };
    }
  }

  return worst
    ? { piece: worst.piece, square: worst.square, netLoss: worst.netLoss }
    : null;
}

/**
 * Chess.com-style sound sacrifice check for Brilliant (!!) moves:
 * Verifies the player was NOT already losing that material by force before the move
 * (prevents forks or hopeless positions from counting as sacrifices), and intentionally
 * offered at least an exchange or piece while maintaining strong compensation.
 */
export function detectSoundSacrifice(params: {
  fenBefore: string;
  fenAfter: string;
  moverColor: Color;
  playedMove: Move;
  evalBefore: PositionEvaluation;
  evalAfter: PositionEvaluation;
}): boolean {
  const { fenBefore, fenAfter, moverColor, playedMove, evalBefore, evalAfter } = params;
  if (playedMove.piece === "k") return false;

  const matBeforeCp = computeMaterialBalanceCp(fenBefore, moverColor);
  const cpBeforeMover = evalEquivalentCpForColor(evalBefore, moverColor);

  // If engine evaluation before the move was already way below static material,
  // a piece was already forked/trapped by force rather than sacrificed voluntarily.
  if (cpBeforeMover < matBeforeCp - 150) {
    return false;
  }

  const after = new Chess(fenAfter);
  const oppCaptures = after.moves({ verbose: true }).filter((m) => m.captured);
  if (oppCaptures.length === 0) return false;

  const immediateGain = playedMove.captured ? PIECE_VALUE[playedMove.captured] : 0;
  const oppBestReplyTo = evalAfter.bestMove?.to ?? null;

  for (const cap of oppCaptures) {
    const victimCell = after.get(cap.to);
    if (!victimCell || victimCell.color !== moverColor) continue;
    const victimVal = PIECE_VALUE[victimCell.type];
    if (victimVal < 3) continue;

    const attackerVal = PIECE_VALUE[cap.piece];
    const defended = after.isAttacked(cap.to, moverColor);
    const expectedLossOnSquare = defended ? victimVal - attackerVal : victimVal;
    const netLoss = expectedLossOnSquare - immediateGain;

    // Classic exchange sacrifice (e.g., Rxf6 gxf6 Qxf6: Rook=5 for Minor=3 + Pawn=1)
    const isClassicExchangeSac =
      victimVal === 5 && immediateGain === 3 && attackerVal === 1 && cap.to === playedMove.to;

    if (netLoss < 2 && !isClassicExchangeSac) continue;

    const isDirectOffer = cap.to === playedMove.to;
    if (isDirectOffer) {
      return true;
    }

    // Indirect sacrifice (leaving a piece en prise elsewhere to launch an attack):
    // Require either that opponent's engine-best reply captures it, or the piece is undefended
    // while our move created a forcing tactical threat (check, capture, or promotion).
    const forcingPlayed =
      after.inCheck() || Boolean(playedMove.captured) || Boolean(playedMove.promotion);
    if (oppBestReplyTo === cap.to || (!defended && forcingPlayed)) {
      return true;
    }
  }

  return false;
}

export function detectMissedAdvantageousCapture(
  fenBefore: string,
  bestMove: UciMove | null,
): Square | null {
  if (!bestMove) return null;
  const before = new Chess(fenBefore);
  const mover = before.turn();
  const opp: Color = mover === "w" ? "b" : "w";
  const legal = before
    .moves({ verbose: true })
    .find(
      (m) =>
        m.from === bestMove.from &&
        m.to === bestMove.to &&
        (m.promotion ?? undefined) === bestMove.promotion,
    );
  if (!legal || !legal.captured) return null;
  const capturedVal = PIECE_VALUE[legal.captured];
  if (capturedVal < 3) return null;
  const attackerVal = PIECE_VALUE[legal.piece];
  const defendedByOpp = before.isAttacked(legal.to, opp);
  if (!defendedByOpp || capturedVal - attackerVal >= 2) {
    return legal.to;
  }
  return null;
}

export function buildCoachComment(params: {
  classification: MoveClassification;
  moverColor: Color;
  fenBefore: string;
  fenAfter: string;
  move: Move;
  evalBefore: PositionEvaluation;
  evalAfter: PositionEvaluation;
  bestMove: UciMove | null;
  bestMoveSan: string | null;
  openingName: string | null;
}): string {
  const {
    classification,
    moverColor,
    fenBefore,
    fenAfter,
    move,
    evalBefore,
    evalAfter,
    bestMove,
    bestMoveSan,
    openingName,
  } = params;

  if (evalAfter.terminal === "checkmate") {
    return "Xeque-mate!";
  }
  if (evalAfter.terminal === "draw") {
    return "Partida empatada.";
  }

  if (classification === "book" && openingName) {
    return `Lance teórico: ${openingName}.`;
  }
  if (classification === "brilliant") {
    return "Sacrifício brilhante! Entrega material em troca de iniciativa decisiva.";
  }
  if (classification === "great") {
    const mateAfter = moverMateCount(evalAfter, moverColor);
    if (mateAfter !== null && mateAfter > 0) {
      return `Grande lance! Encontra a sequência única de mate em ${mateAfter}.`;
    }
    return "Grande lance! Única jogada forte para sustentar ou dominar a posição.";
  }

  const mateBefore = moverMateCount(evalBefore, moverColor);
  const mateAfter = moverMateCount(evalAfter, moverColor);

  // Allowed a brand-new forced mate for the opponent
  if (
    (classification === "blunder" || classification === "mistake") &&
    mateAfter !== null &&
    mateAfter < 0 &&
    (mateBefore === null || mateBefore >= 0)
  ) {
    return `Cuidado: esse lance permite mate forçado em ${Math.abs(mateAfter)}.`;
  }

  // Missed a forced mate that was available before the move
  if (
    (classification === "miss" || classification === "mistake" || classification === "blunder") &&
    mateBefore !== null &&
    mateBefore > 0 &&
    (mateAfter === null || mateAfter <= 0)
  ) {
    return bestMoveSan
      ? `Existia mate em ${mateBefore} começando com ${bestMoveSan}.`
      : `Existia mate forçado em ${mateBefore}.`;
  }

  if (
    classification === "blunder" ||
    classification === "mistake" ||
    classification === "inaccuracy"
  ) {
    const hung = detectHungPiece(fenAfter, moverColor, move);
    if (hung) {
      const p = PIECE_PHRASE[hung.piece];
      return `Você deixou ${p.pronoun} ${p.name} ${p.participle} em ${hung.square}.`;
    }
  }

  if (
    classification === "miss" ||
    classification === "mistake" ||
    classification === "inaccuracy" ||
    classification === "blunder"
  ) {
    const missedCapSq = detectMissedAdvantageousCapture(fenBefore, bestMove);
    if (missedCapSq && bestMoveSan) {
      return `Havia captura vantajosa em ${missedCapSq} com ${bestMoveSan}.`;
    }
  }

  switch (classification) {
    case "best":
      return "Melhor lance da posição.";
    case "excellent":
      return "Excelente lance, mantendo pressão e precisão.";
    case "good":
      return "Bom lance, segue um plano seguro na posição.";
    case "miss":
      return bestMoveSan
        ? `Chance perdida: ${bestMoveSan} aproveitava a falha tática adversária.`
        : "Chance perdida de obter vantagem clara.";
    case "inaccuracy":
      return bestMoveSan
        ? `Imprecisão: ${bestMoveSan} mantinha coordenação superior.`
        : "Imprecisão que cede pequena iniciativa.";
    case "mistake":
      return bestMoveSan
        ? `Erro: ${bestMoveSan} evitava perder terreno importante.`
        : "Erro que entrega vantagem clara ao adversário.";
    case "blunder":
      return bestMoveSan
        ? `Capivara: ${bestMoveSan} era essencial para defender a posição.`
        : "Capivara grave que compromete a partida.";
    default:
      return "Lance avaliado.";
  }
}
