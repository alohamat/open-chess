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
  { pronoun: string; article: string; name: string; participle: string }
> = {
  p: { pronoun: "seu", article: "um", name: "peão", participle: "pendurado" },
  n: { pronoun: "seu", article: "um", name: "cavalo", participle: "pendurado" },
  b: { pronoun: "seu", article: "um", name: "bispo", participle: "pendurado" },
  r: { pronoun: "sua", article: "uma", name: "torre", participle: "pendurada" },
  q: { pronoun: "sua", article: "uma", name: "dama", participle: "pendurada" },
  k: { pronoun: "seu", article: "o", name: "rei", participle: "exposto" },
};

const CENTER_SQUARES = new Set<Square>(["d4", "d5", "e4", "e5"]);

const PHRASE_BANK: Record<
  "brilliant" | "great" | "best" | "excellent" | "good" | "miss" | "inaccuracy" | "mistake" | "blunder",
  readonly string[]
> = {
  brilliant: [
    "Sacrifício brilhante! Entrega material em troca de iniciativa decisiva.",
    "Lance genial! O sacrifício abre linhas críticas contra a posição adversária.",
    "Brilhante! Sacrifica material com cálculo preciso para assumir o controle.",
  ],
  great: [
    "Grande lance! Única jogada forte para sustentar ou dominar a posição.",
    "Grande lance! Encontra o recurso exato que a posição exigia.",
    "Grande lance! Mantém o equilíbrio ou a iniciativa no momento crítico.",
  ],
  best: [
    "Melhor lance da posição, maximizando a atividade das peças.",
    "Jogada mais precisa! Aproveita ao máximo os recursos do tabuleiro.",
    "Lance impecável, mantendo coordenação e pressão ideais.",
    "Escolha exata da engine: preserva todas as vantagens da posição.",
  ],
  excellent: [
    "Excelente lance, mantendo pressão e boa coordenação.",
    "Muito bem jogado! Segue firme no plano sem conceder contrajogo.",
    "Ótima continuação, mantendo as peças ativas e bem protegidas.",
  ],
  good: [
    "Bom lance, segue um plano sólido e seguro na posição.",
    "Lance consistente que mantém a estrutura sob controle.",
    "Jogada correta, desenvolvendo o plano sem correr riscos desnecessários.",
  ],
  miss: [
    "Chance perdida de obter vantagem clara.",
    "Oportunidade desperdiçada: havia um golpe tático mais contundente.",
    "Deixou escapar um momento decisivo para pressionar o adversário.",
  ],
  inaccuracy: [
    "Imprecisão que cede um pouco da iniciativa.",
    "Lance um pouco passivo, permitindo ao adversário respirar.",
    "Pequena imprecisão: havia uma casa ou ordem de lances mais ativa.",
  ],
  mistake: [
    "Erro que entrega vantagem clara ao adversário.",
    "Lance impreciso demais: compromete a coordenação da posição.",
    "Erro relevante que abre espaço para contrajogo perigoso.",
  ],
  blunder: [
    "Capivara grave que compromete a partida.",
    "Erro decisivo! A posição desmorona após essa jogada.",
    "Lance muito perigoso que entrega a iniciativa e material ou segurança.",
  ],
};

function pickPhrase(pool: readonly string[], move: Move): string {
  const seed = move.from.charCodeAt(0) + move.to.charCodeAt(1) + move.san.length;
  return pool[seed % pool.length];
}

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

function detectDoubleAttack(fenAfter: string, move: Move, moverColor: Color): string[] {
  const flippedFen = fenAfter.replace(/ [wb] \S+ /, ` ${moverColor} - `);
  try {
    const probe = new Chess(flippedFen);
    const targets = probe
      .moves({ square: move.to, verbose: true })
      .filter((m) => m.captured && PIECE_VALUE[m.captured] >= 3)
      .map((m) => `${PIECE_PHRASE[m.captured!].name} em ${m.to}`);
    const unique = [...new Set(targets)];
    const after = new Chess(fenAfter);
    if (after.inCheck() && unique.length >= 1) {
      return ["rei adversário", unique[0]];
    }
    return unique.length >= 2 ? unique.slice(0, 2) : [];
  } catch {
    return [];
  }
}

function describePositiveContext(params: {
  fenAfter: string;
  moverColor: Color;
  move: Move;
  evalBefore: PositionEvaluation;
  evalAfter: PositionEvaluation;
}): string | null {
  const { fenAfter, moverColor, move, evalBefore, evalAfter } = params;
  const doubleTargets = detectDoubleAttack(fenAfter, move, moverColor);
  if (doubleTargets.length >= 2) {
    return `Aplica um ataque duplo sobre ${doubleTargets[0]} e ${doubleTargets[1]}.`;
  }

  const cpBefore = evalEquivalentCpForColor(evalBefore, moverColor);
  const cpAfter = evalEquivalentCpForColor(evalAfter, moverColor);
  if (cpBefore <= -150 && cpAfter >= 40) {
    return "Vira o jogo e retoma a iniciativa!";
  }
  if (move.san.startsWith("O-O-O")) {
    return "Roque grande: coloca o rei em segurança e ativa a torre da ala da dama.";
  }
  if (move.san.startsWith("O-O")) {
    return "Roque curto: protege o rei e conecta as torres.";
  }
  if (move.promotion) {
    const promoted = PIECE_PHRASE[move.promotion];
    return `Promove o peão para ${promoted.name} e transforma a partida.`;
  }

  const after = new Chess(fenAfter);
  if (after.inCheck()) {
    return move.captured
      ? `Captura ${PIECE_PHRASE[move.captured].article} ${PIECE_PHRASE[move.captured].name} com xeque, ganhando tempo.`
      : "Aplica xeque e força a reação do rei adversário.";
  }
  if (move.captured && PIECE_VALUE[move.captured] >= 3) {
    const cap = PIECE_PHRASE[move.captured];
    return `Captura ${cap.article} ${cap.name} em ${move.to} mantendo a coordenação.`;
  }
  if ((move.piece === "n" || move.piece === "b") && (move.from.endsWith("1") || move.from.endsWith("8"))) {
    return CENTER_SQUARES.has(move.to)
      ? `Desenvolve o ${PIECE_PHRASE[move.piece].name} direto para o centro em ${move.to}.`
      : `Desenvolve o ${PIECE_PHRASE[move.piece].name} para uma casa ativa em ${move.to}.`;
  }
  if (move.piece === "p" && CENTER_SQUARES.has(move.to)) {
    return `Avança no centro com ${move.san} para disputar espaço.`;
  }
  if (cpBefore < 120 && cpAfter >= 220) {
    return "Consolida uma vantagem clara na posição.";
  }
  return null;
}

function describeBestMoveHint(bestMoveSan: string): string {
  if (bestMoveSan.startsWith("O-O")) {
    return `${bestMoveSan} colocava o rei em segurança`;
  }
  if (bestMoveSan.includes("+")) {
    return `${bestMoveSan} aplicava xeque e ganhava iniciativa`;
  }
  if (bestMoveSan.includes("=")) {
    return `${bestMoveSan} promovia o peão com vantagem decisiva`;
  }
  if (bestMoveSan.includes("x")) {
    return `${bestMoveSan} capturava material com melhor coordenação`;
  }
  return `${bestMoveSan} mantinha controle superior da posição`;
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
    return `Xeque-mate com ${move.san}! Vitória decisiva no tabuleiro.`;
  }
  if (evalAfter.terminal === "draw") {
    return "Partida empatada: nenhum dos lados tem mais progresso forçado.";
  }

  if (classification === "book" && openingName) {
    return `Lance teórico: ${openingName}. Segue os princípios clássicos da abertura.`;
  }

  const mateBefore = moverMateCount(evalBefore, moverColor);
  const mateAfter = moverMateCount(evalAfter, moverColor);

  if (classification === "brilliant") {
    const extra = describePositiveContext({ fenAfter, moverColor, move, evalBefore, evalAfter });
    return extra ? `Sacrifício brilhante! ${extra}` : pickPhrase(PHRASE_BANK.brilliant, move);
  }
  if (classification === "great") {
    if (mateAfter !== null && mateAfter > 0) {
      return `Grande lance! Encontra a sequência única de mate em ${mateAfter}.`;
    }
    const extra = describePositiveContext({ fenAfter, moverColor, move, evalBefore, evalAfter });
    return extra ? `Grande lance! ${extra}` : pickPhrase(PHRASE_BANK.great, move);
  }

  // Allowed a brand-new forced mate for the opponent
  if (
    (classification === "blunder" || classification === "mistake") &&
    mateAfter !== null &&
    mateAfter < 0 &&
    (mateBefore === null || mateBefore >= 0)
  ) {
    const hint = bestMoveSan ? ` ${describeBestMoveHint(bestMoveSan)}.` : "";
    return `Cuidado: esse lance permite mate forçado em ${Math.abs(mateAfter)}.${hint}`;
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
      const hint = bestMoveSan ? ` ${describeBestMoveHint(bestMoveSan)}.` : "";
      return `Você deixou ${p.pronoun} ${p.name} ${p.participle} em ${hung.square}.${hint}`;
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

  if (classification === "best" || classification === "excellent" || classification === "good") {
    const context = describePositiveContext({ fenAfter, moverColor, move, evalBefore, evalAfter });
    if (context) {
      const prefix =
        classification === "best"
          ? "Melhor lance!"
          : classification === "excellent"
            ? "Excelente lance!"
            : "Bom lance!";
      return `${prefix} ${context}`;
    }
    return pickPhrase(PHRASE_BANK[classification], move);
  }

  const cpBefore = evalEquivalentCpForColor(evalBefore, moverColor);
  const cpAfter = evalEquivalentCpForColor(evalAfter, moverColor);
  if (
    (classification === "blunder" || classification === "mistake") &&
    cpBefore >= 200 &&
    cpAfter <= -40
  ) {
    const hint = bestMoveSan ? ` ${describeBestMoveHint(bestMoveSan)}.` : "";
    return `Desperdiça uma vantagem clara e vira a avaliação contra você.${hint}`;
  }

  switch (classification) {
    case "miss":
      return bestMoveSan
        ? `Chance perdida: ${describeBestMoveHint(bestMoveSan)}.`
        : pickPhrase(PHRASE_BANK.miss, move);
    case "inaccuracy":
      return bestMoveSan
        ? `Imprecisão: ${describeBestMoveHint(bestMoveSan)}.`
        : pickPhrase(PHRASE_BANK.inaccuracy, move);
    case "mistake":
      return bestMoveSan
        ? `Erro: ${describeBestMoveHint(bestMoveSan)}.`
        : pickPhrase(PHRASE_BANK.mistake, move);
    case "blunder":
      return bestMoveSan
        ? `Capivara: ${describeBestMoveHint(bestMoveSan)}.`
        : pickPhrase(PHRASE_BANK.blunder, move);
    default:
      return "Lance avaliado.";
  }
}
