import { Chess } from "chess.js";
import { beforeEach, describe, expect, it } from "vitest";
import {
  clearPuzzleProgress,
  filterPuzzles,
  getPuzzleStateAtStep,
  loadPuzzleProgress,
  parseUciMove,
  recordPuzzleSolved,
  validatePuzzleMove,
} from "./puzzleEngine";
import {
  CURATED_PUZZLES,
  PUZZLE_DATASET_ATTRIBUTION,
  PUZZLE_DIFFICULTY_META,
  PUZZLE_THEME_META,
} from "./puzzlesData";

describe("Curated Chess Puzzles Dataset & Engine", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("has valid FENs, legal solution sequences, and checkmate verification for mate puzzles", () => {
    expect(CURATED_PUZZLES.length).toBeGreaterThanOrEqual(24);
    expect(PUZZLE_DATASET_ATTRIBUTION).toMatch(/CC0 1\.0/);

    const ids = new Set<string>();
    for (const puzzle of CURATED_PUZZLES) {
      expect(ids.has(puzzle.id)).toBe(false);
      ids.add(puzzle.id);

      expect(PUZZLE_THEME_META[puzzle.theme]).toBeDefined();
      expect(PUZZLE_DIFFICULTY_META[puzzle.difficulty]).toBeDefined();
      expect(puzzle.solution.length).toBeGreaterThanOrEqual(1);
      expect(puzzle.source.length).toBeGreaterThan(0);

      // Replay full solution using chess.js
      const finalState = getPuzzleStateAtStep(puzzle, puzzle.solution.length);
      const finalBoard = new Chess(finalState.fen);

      if (
        puzzle.theme === "mate-in-1" ||
        puzzle.theme === "mate-in-2" ||
        puzzle.theme === "mate-in-3"
      ) {
        expect(finalBoard.isCheckmate(), `Puzzle ${puzzle.id} did not end in checkmate`).toBe(true);
      }
    }
  });

  it("validates correct single-move and multi-move puzzle solutions with automatic opponent replies", () => {
    const mateIn1 = CURATED_PUZZLES.find((p) => p.id === "m1-corredor")!;
    const firstMove = parseUciMove(mateIn1.solution[0]);
    const res1 = validatePuzzleMove(
      mateIn1,
      0,
      mateIn1.fen,
      firstMove.from,
      firstMove.to,
      firstMove.promotion,
    );

    expect(res1.valid).toBe(true);
    if (res1.valid) {
      expect(res1.correct).toBe(true);
      if (res1.correct) {
        expect(res1.solved).toBe(true);
        expect(res1.opponentReply).toBeNull();
      }
    }

    const mateIn2 = CURATED_PUZZLES.find((p) => p.id === "m2-anastasia")!;
    const m2Step0 = parseUciMove(mateIn2.solution[0]);
    const res2a = validatePuzzleMove(
      mateIn2,
      0,
      mateIn2.fen,
      m2Step0.from,
      m2Step0.to,
      m2Step0.promotion,
    );
    expect(res2a.valid).toBe(true);
    if (res2a.valid && res2a.correct) {
      expect(res2a.solved).toBe(false);
      expect(res2a.opponentReply).not.toBeNull();
      expect(res2a.nextStepIndex).toBe(2);

      const m2Step2 = parseUciMove(mateIn2.solution[2]);
      const res2b = validatePuzzleMove(
        mateIn2,
        res2a.nextStepIndex,
        res2a.nextFen,
        m2Step2.from,
        m2Step2.to,
        m2Step2.promotion,
      );
      expect(res2b.valid).toBe(true);
      if (res2b.valid && res2b.correct) {
        expect(res2b.solved).toBe(true);
      }
    }
  });

  it("rejects incorrect legal moves and illegal moves cleanly", () => {
    const puzzle = CURATED_PUZZLES.find((p) => p.id === "m1-corredor")!;

    // Legal but wrong move: Ra2
    const wrong = validatePuzzleMove(puzzle, 0, puzzle.fen, "a1", "a2");
    expect(wrong.valid).toBe(true);
    if (wrong.valid) {
      expect(wrong.correct).toBe(false);
    }

    // Illegal move: Ra1-b2
    const illegal = validatePuzzleMove(puzzle, 0, puzzle.fen, "a1", "b2");
    expect(illegal.valid).toBe(false);
  });

  it("filters puzzles by theme, difficulty, and unsolved status, and persists progress", () => {
    const forks = filterPuzzles(CURATED_PUZZLES, { theme: "fork" });
    expect(forks.length).toBeGreaterThanOrEqual(3);
    expect(forks.every((p) => p.theme === "fork" || p.themes.includes("fork"))).toBe(true);

    const beginners = filterPuzzles(CURATED_PUZZLES, { difficulty: "beginner" });
    expect(beginners.length).toBeGreaterThanOrEqual(5);
    expect(beginners.every((p) => p.difficulty === "beginner")).toBe(true);

    let progress = loadPuzzleProgress();
    expect(progress).toEqual({});

    progress = recordPuzzleSolved(progress, "m1-corredor", 1, false);
    expect(loadPuzzleProgress()["m1-corredor"]?.attempts).toBe(1);

    const unsolved = filterPuzzles(CURATED_PUZZLES, {
      onlyUnsolved: true,
      progress,
    });
    expect(unsolved.some((p) => p.id === "m1-corredor")).toBe(false);

    progress = clearPuzzleProgress();
    expect(progress).toEqual({});
    expect(loadPuzzleProgress()).toEqual({});
  });
});
