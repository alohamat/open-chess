import { act, renderHook } from "@testing-library/react";
import { Chess, type Move } from "chess.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  useReviewBoardController,
  type GameReviewController,
} from "./useReviewBoardController";

function makeSampleGame() {
  const g = new Chess();
  const fens = [g.fen()];
  const history: Move[] = [];
  for (const san of ["e4", "e5", "Nf3", "Nc6"]) {
    const move = g.move(san);
    history.push(move);
    fens.push(g.fen());
  }
  return { history, fens };
}

function makeMockReview(overrides?: Partial<GameReviewController>): GameReviewController {
  return {
    reviewOpen: true,
    reviewStatus: "ready",
    reviewError: null,
    progress: { completed: 4, total: 4 },
    reviewPly: 2,
    setReviewPly: vi.fn(),
    plies: [],
    summary: {
      whiteAccuracy: 95,
      blackAccuracy: 90,
      whiteCounts: {
        brilliant: 0,
        great: 0,
        best: 2,
        excellent: 0,
        good: 0,
        book: 0,
        inaccuracy: 0,
        mistake: 0,
        miss: 0,
        blunder: 0,
      },
      blackCounts: {
        brilliant: 0,
        great: 0,
        best: 2,
        excellent: 0,
        good: 0,
        book: 0,
        inaccuracy: 0,
        mistake: 0,
        miss: 0,
        blunder: 0,
      },
    },
    keyErrorPlies: [],
    jumpToNextKeyError: vi.fn(() => null),
    startReview: vi.fn(),
    cancelReview: vi.fn(),
    exitReview: vi.fn(),
    showBestMoveArrow: true,
    setShowBestMoveArrow: vi.fn(),
    coachShowBestArrow: false,
    setCoachShowBestArrow: vi.fn(),
    latestCoachPly: null,
    latestBotPly: null,
    liveEval: null,
    isAnalyzingLive: false,
    inVariation: false,
    variationBasePly: null,
    variationMoves: [],
    variationFens: [],
    variationEval: null,
    variationAnalyzing: false,
    playVariationMove: vi.fn(() => null),
    stepVariationBack: vi.fn(),
    exitVariation: vi.fn(),
    ...overrides,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("useReviewBoardController", () => {
  it("handles Arrow/Home/End/Escape keyboard shortcuts and plays forward sound only", () => {
    const { history, fens } = makeSampleGame();
    const review = makeMockReview({ reviewPly: 1 });
    const playSound = vi.fn();

    renderHook(() =>
      useReviewBoardController({
        review,
        history,
        fens,
        mode: "local",
        playerColor: "w",
        playSound,
        escapeToExit: true,
      }),
    );

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
    });
    expect(review.setReviewPly).toHaveBeenCalledWith(2);
    expect(playSound).toHaveBeenCalledTimes(1);

    playSound.mockClear();
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft" }));
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Home" }));
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "End" }));
    });
    expect(review.setReviewPly).toHaveBeenCalledWith(0);
    expect(review.setReviewPly).toHaveBeenCalledWith(4);
    expect(playSound).not.toHaveBeenCalled();

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(review.exitReview).toHaveBeenCalledTimes(1);
  });

  it("sets pending promotion for variation promotion moves and confirms promotion", () => {
    const g = new Chess("4k3/P7/8/8/8/8/8/4K3 w - - 0 1");
    const promoMove = new Chess(g.fen()).move({ from: "a7", to: "a8", promotion: "q" });
    const playVariationMove = vi.fn(() => promoMove);
    const review = makeMockReview({ reviewPly: 0, playVariationMove });
    const playSound = vi.fn();

    const { result } = renderHook(() =>
      useReviewBoardController({
        review,
        history: [],
        fens: [g.fen()],
        mode: "local",
        playerColor: "w",
        playSound,
      }),
    );

    act(() => {
      expect(result.current.handleReviewMove("a7", "a8")).toBe(true);
    });
    expect(result.current.reviewPending).toEqual({ from: "a7", to: "a8" });
    expect(playVariationMove).not.toHaveBeenCalled();

    act(() => {
      result.current.handleReviewPromote("q");
    });
    expect(result.current.reviewPending).toBeNull();
    expect(playVariationMove).toHaveBeenCalledWith("a7", "a8", "q");
    expect(playSound).toHaveBeenCalledTimes(1);
  });
});
