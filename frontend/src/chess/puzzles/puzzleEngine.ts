import { Chess, type Color, type Move, type Square } from "chess.js";
import type { PromotionPiece } from "../useChessGame";
import type {
  PuzzleDifficulty,
  PuzzleItem,
  PuzzleProgressMap,
  PuzzleTheme,
} from "./types";

const PUZZLE_PROGRESS_STORAGE_KEY = "open-chess:puzzle-progress";

export interface ParsedUci {
  from: Square;
  to: Square;
  promotion?: PromotionPiece;
}

export function parseUciMove(uci: string): ParsedUci {
  const from = uci.slice(0, 2) as Square;
  const to = uci.slice(2, 4) as Square;
  const promoChar = uci.slice(4, 5);
  const promotion =
    promoChar === "q" || promoChar === "r" || promoChar === "b" || promoChar === "n"
      ? (promoChar as PromotionPiece)
      : undefined;
  return { from, to, promotion };
}

export function formatUciMove(
  from: Square,
  to: Square,
  promotion?: PromotionPiece,
): string {
  return `${from}${to}${promotion ?? ""}`;
}

export interface PuzzleStepState {
  fen: string;
  lastMove: Move | null;
  turn: Color;
  history: Move[];
}

/**
 * Replays `stepCount` moves from `puzzle.solution` starting at `puzzle.fen`.
 * `stepCount = 0` returns the initial puzzle position.
 */
export function getPuzzleStateAtStep(
  puzzle: PuzzleItem,
  stepCount: number,
): PuzzleStepState {
  const game = new Chess(puzzle.fen);
  const clamped = Math.max(0, Math.min(puzzle.solution.length, stepCount));
  const history: Move[] = [];

  for (let i = 0; i < clamped; i++) {
    const parsed = parseUciMove(puzzle.solution[i]);
    const move = game.move({
      from: parsed.from,
      to: parsed.to,
      promotion: parsed.promotion,
    });
    if (!move) {
      throw new Error(
        `Invalid solution move "${puzzle.solution[i]}" at step ${i} for puzzle "${puzzle.id}".`,
      );
    }
    history.push(move);
  }

  return {
    fen: game.fen(),
    lastMove: history.length > 0 ? history[history.length - 1] : null,
    turn: game.turn(),
    history,
  };
}

export type MoveCheckResult =
  | { valid: false; reason: "illegal" }
  | {
      valid: true;
      correct: false;
      playedMove: Move;
    }
  | {
      valid: true;
      correct: true;
      playedMove: Move;
      nextFen: string;
      solved: boolean;
      opponentReply: {
        move: Move;
        nextFen: string;
      } | null;
      nextStepIndex: number;
    };

/**
 * Validates a user's move at `stepIndex` against `puzzle.solution[stepIndex]`.
 * If correct and there is an opponent reply at `stepIndex + 1`, applies it automatically.
 */
export function validatePuzzleMove(
  puzzle: PuzzleItem,
  stepIndex: number,
  currentFen: string,
  from: Square,
  to: Square,
  promotion?: PromotionPiece,
): MoveCheckResult {
  const game = new Chess(currentFen);
  let playedMove: Move;
  try {
    playedMove = game.move({ from, to, promotion });
  } catch {
    return { valid: false, reason: "illegal" };
  }

  const expectedUci = puzzle.solution[stepIndex];
  if (!expectedUci) {
    return { valid: true, correct: false, playedMove };
  }

  const playedUci = formatUciMove(from, to, promotion);
  const isMateTheme =
    puzzle.theme === "mate-in-1" ||
    puzzle.theme === "mate-in-2" ||
    puzzle.theme === "mate-in-3";
  const isFinalStep = stepIndex >= puzzle.solution.length - 1;

  // Accept exact solution match, or any immediate checkmate on the final move of a mate puzzle.
  const isCorrect =
    playedUci === expectedUci || (isFinalStep && isMateTheme && game.isCheckmate());

  if (!isCorrect) {
    return { valid: true, correct: false, playedMove };
  }

  const afterPlayerFen = game.fen();
  const replyUci = puzzle.solution[stepIndex + 1];

  if (!replyUci || game.isGameOver()) {
    return {
      valid: true,
      correct: true,
      playedMove,
      nextFen: afterPlayerFen,
      solved: true,
      opponentReply: null,
      nextStepIndex: puzzle.solution.length,
    };
  }

  const parsedReply = parseUciMove(replyUci);
  const replyMove = game.move({
    from: parsedReply.from,
    to: parsedReply.to,
    promotion: parsedReply.promotion,
  });

  if (!replyMove) {
    return {
      valid: true,
      correct: true,
      playedMove,
      nextFen: afterPlayerFen,
      solved: true,
      opponentReply: null,
      nextStepIndex: stepIndex + 1,
    };
  }

  return {
    valid: true,
    correct: true,
    playedMove,
    nextFen: game.fen(),
    solved: stepIndex + 2 >= puzzle.solution.length,
    opponentReply: {
      move: replyMove,
      nextFen: game.fen(),
    },
    nextStepIndex: stepIndex + 2,
  };
}

export interface PuzzleFilterOptions {
  theme?: PuzzleTheme | "all";
  difficulty?: PuzzleDifficulty | "all";
  onlyUnsolved?: boolean;
  progress?: PuzzleProgressMap;
}

export function filterPuzzles(
  puzzles: PuzzleItem[],
  options: PuzzleFilterOptions,
): PuzzleItem[] {
  const { theme = "all", difficulty = "all", onlyUnsolved = false, progress = {} } = options;
  return puzzles.filter((puzzle) => {
    if (theme !== "all" && puzzle.theme !== theme && !puzzle.themes.includes(theme)) {
      return false;
    }
    if (difficulty !== "all" && puzzle.difficulty !== difficulty) {
      return false;
    }
    if (onlyUnsolved && progress[puzzle.id]) {
      return false;
    }
    return true;
  });
}

export function loadPuzzleProgress(): PuzzleProgressMap {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(PUZZLE_PROGRESS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as PuzzleProgressMap;
  } catch {
    return {};
  }
}

export function savePuzzleProgress(progress: PuzzleProgressMap): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PUZZLE_PROGRESS_STORAGE_KEY, JSON.stringify(progress));
  } catch {
    // Ignore storage quota / security errors.
  }
}

export function recordPuzzleSolved(
  progress: PuzzleProgressMap,
  puzzleId: string,
  attempts: number,
  usedHint: boolean,
): PuzzleProgressMap {
  const next: PuzzleProgressMap = {
    ...progress,
    [puzzleId]: {
      solvedAt: new Date().toISOString(),
      attempts: Math.max(1, attempts),
      usedHint,
    },
  };
  savePuzzleProgress(next);
  return next;
}

export function clearPuzzleProgress(): PuzzleProgressMap {
  if (typeof window !== "undefined") {
    try {
      window.localStorage.removeItem(PUZZLE_PROGRESS_STORAGE_KEY);
    } catch {
      // Ignore
    }
  }
  return {};
}
