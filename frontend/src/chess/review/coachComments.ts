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

const PIECE_PHRASE: Record<PieceSymbol, { pronoun: string; name: string }> = {
  p: { pronoun: "seu", name: "peão" },
  n: { pronoun: "seu", name: "cavalo" },
  b: { pronoun: "seu", name: "bispo" },
  r: { pronoun: "sua", name: "torre" },
  q: { pronoun: "sua", name: "dama" },
  k: { pronoun: "seu", name: "rei" },
};

export interface HungPieceInfo {
  piece: PieceSymbol;
  square: Square;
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

  return worst ? { piece: worst.piece, square: worst.square } : null;
}

export function detectSoundSacrifice(
  fenAfter: string,
  moverColor: Color,
  playedMove: Move,
): boolean {
  return detectHungPiece(fenAfter, moverColor, playedMove) !== null;
}

function detectMissedAdvantageousCapture(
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
  if (!defendedByOpp || capturedVal > attackerVal) {
    return legal.to;
  }
  return null;
}

export function moverMateCount(ev: PositionEvaluation, moverColor: Color): number | null {
  if (ev.mateWhite === null || ev.terminal !== null) return null;
  return moverColor === "w" ? ev.mateWhite : -ev.mateWhite;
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
    return "Sacrifício brilhante! Entrega material mantendo ataque forte.";
  }
  if (classification === "great") {
    return "Grande lance! Única jogada que sustenta a posição.";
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
      return `Você deixou ${p.pronoun} ${p.name} pendurada em ${hung.square}.`.replace(
        "seu peão pendurada",
        "seu peão pendurado",
      ).replace("seu cavalo pendurada", "seu cavalo pendurado").replace("seu bispo pendurada", "seu bispo pendurado");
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
      return "Excelente lance, mantendo boa posição.";
    case "good":
      return "Lance sólido, segue o plano da posição.";
    case "miss":
      return bestMoveSan
        ? `Chance perdida: ${bestMoveSan} punia o erro adversário.`
        : "Chance perdida de ampliar a vantagem.";
    case "inaccuracy":
      return bestMoveSan
        ? `Imprecisão: ${bestMoveSan} era mais preciso aqui.`
        : "Imprecisão posicional.";
    case "mistake":
      return bestMoveSan
        ? `Erro: ${bestMoveSan} mantinha defesa superior.`
        : "Erro que cede vantagem ao adversário.";
    case "blunder":
      return bestMoveSan
        ? `Capivara: ${bestMoveSan} evitava perder a posição.`
        : "Capivara que compromete a posição.";
    default:
      return "Lance avaliado.";
  }
}
