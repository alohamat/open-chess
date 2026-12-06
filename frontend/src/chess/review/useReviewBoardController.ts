import { Chess, type Color, type Move, type Square } from "chess.js";
import { useCallback, useEffect, useMemo, useState } from "react";
import { resolveMoveSound, type SoundCue } from "../../audio/soundEvents";
import { boardSnapshotAtFen, type BoardSnapshot } from "../boardSnapshot";
import { downloadPgnFile } from "../pgn";
import type { UciMove } from "../bot/types";
import type { MatchMode, PendingPromotion, PromotionPiece } from "../types";
import type { MoveClassification, PositionEvaluation, ReviewedPly } from "./types";
import type { useGameReview } from "./useGameReview";

export type GameReviewController = ReturnType<typeof useGameReview>;

export interface UseReviewBoardControllerOptions {
  review: GameReviewController;
  history: Move[];
  fens: string[];
  mode: MatchMode;
  playerColor: Color;
  playSound: (cue: SoundCue) => void;
  escapeToExit?: boolean;
}

export interface ReviewBoardController {
  reviewingReady: boolean;
  reviewDisplayFen: string | null;
  reviewBoardState: BoardSnapshot | null;
  reviewPending: PendingPromotion | null;
  clearReviewPending: () => void;
  currentReviewItem: ReviewedPly | undefined;
  reviewLastMove: Move | null;
  reviewBadgeOverlay: { square: Square; classification: MoveClassification } | null;
  reviewBestMoveArrow: Pick<UciMove, "from" | "to"> | null;
  reviewActiveEval: PositionEvaluation | null;
  playPlyMoveSound: (ply: number) => void;
  stepReviewTo: (targetPly: number, playForwardSound: boolean) => void;
  handleNextError: () => void;
  reviewLegalTargets: (from: Square) => Move[];
  handleReviewMove: (from: Square, to: Square) => boolean;
  handleReviewPromote: (piece: PromotionPiece) => void;
  pgnNotice: boolean;
  exportPgn: (pgn: string, filename?: string) => void;
}

export function useReviewBoardController({
  review,
  history,
  fens,
  mode,
  playerColor,
  playSound,
  escapeToExit = false,
}: UseReviewBoardControllerOptions): ReviewBoardController {
  const [reviewPending, setReviewPending] = useState<PendingPromotion | null>(null);
  const [pgnNotice, setPgnNotice] = useState(false);

  const clearReviewPending = useCallback(() => setReviewPending(null), []);

  useEffect(() => {
    if (!pgnNotice) return;
    const timer = window.setTimeout(() => setPgnNotice(false), 2500);
    return () => window.clearTimeout(timer);
  }, [pgnNotice]);

  const exportPgn = useCallback((pgn: string, filename?: string) => {
    downloadPgnFile(pgn, filename);
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(pgn).catch(() => {});
    }
    setPgnNotice(true);
  }, []);

  const playPlyMoveSound = useCallback(
    (ply: number) => {
      if (ply < 1) return;
      const move = history[ply - 1];
      const afterFen = fens[ply];
      if (!move || !afterFen) return;
      const afterChess = new Chess(afterFen);
      playSound(
        resolveMoveSound({
          move,
          inCheck: afterChess.inCheck(),
          gameOver: afterChess.isGameOver(),
          mode,
          playerColor,
        }),
      );
    },
    [fens, history, mode, playerColor, playSound],
  );

  const {
    reviewOpen,
    reviewPly,
    reviewStatus,
    setReviewPly,
    exitReview,
    jumpToNextKeyError,
    playVariationMove,
  } = review;

  const stepReviewTo = useCallback(
    (targetPly: number, playForwardSound: boolean) => {
      const clamped = Math.max(0, Math.min(history.length, targetPly));
      if (playForwardSound && clamped > reviewPly && clamped >= 1) {
        playPlyMoveSound(clamped);
      }
      setReviewPly(clamped);
    },
    [history.length, playPlyMoveSound, reviewPly, setReviewPly],
  );

  const handleNextError = useCallback(() => {
    const prevPly = reviewPly;
    const nextPly = jumpToNextKeyError();
    if (nextPly !== null && nextPly > prevPly) {
      playPlyMoveSound(nextPly);
    }
  }, [jumpToNextKeyError, playPlyMoveSound, reviewPly]);

  useEffect(() => {
    if (!reviewOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT")
      ) {
        return;
      }
      if (escapeToExit && e.key === "Escape") {
        e.preventDefault();
        exitReview();
        return;
      }
      if (reviewStatus !== "ready") return;
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        stepReviewTo(reviewPly - 1, false);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        stepReviewTo(reviewPly + 1, true);
      } else if (e.key === "Home") {
        e.preventDefault();
        stepReviewTo(0, false);
      } else if (e.key === "End") {
        e.preventDefault();
        stepReviewTo(history.length, false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    escapeToExit,
    exitReview,
    history.length,
    reviewOpen,
    reviewPly,
    reviewStatus,
    stepReviewTo,
  ]);

  const reviewingReady = reviewOpen && reviewStatus === "ready";

  const reviewDisplayFen = useMemo(() => {
    if (!reviewingReady) return null;
    if (review.inVariation && review.variationFens.length > 0) {
      return review.variationFens[review.variationFens.length - 1];
    }
    return fens[reviewPly] ?? fens[fens.length - 1];
  }, [fens, review.inVariation, review.variationFens, reviewPly, reviewingReady]);

  const reviewBoardState = useMemo(() => {
    if (!reviewDisplayFen) return null;
    return boardSnapshotAtFen(reviewDisplayFen);
  }, [reviewDisplayFen]);

  const reviewLegalTargets = useCallback(
    (from: Square): Move[] => {
      if (!reviewDisplayFen) return [];
      return new Chess(reviewDisplayFen).moves({ square: from, verbose: true });
    },
    [reviewDisplayFen],
  );

  const playVariationAudio = useCallback(
    (move: Move) => {
      const nextGame = new Chess(move.after);
      playSound(
        resolveMoveSound({
          move,
          inCheck: nextGame.inCheck(),
          gameOver: nextGame.isGameOver(),
          mode,
          playerColor,
        }),
      );
    },
    [mode, playerColor, playSound],
  );

  const handleReviewMove = useCallback(
    (from: Square, to: Square): boolean => {
      if (!reviewDisplayFen) return false;
      const g = new Chess(reviewDisplayFen);
      const matching = g.moves({ square: from, verbose: true }).filter((m) => m.to === to);
      if (matching.length === 0) return false;
      if (matching.some((m) => m.promotion)) {
        setReviewPending({ from, to });
        return true;
      }
      const move = playVariationMove(from, to);
      if (!move) return false;
      playVariationAudio(move);
      return true;
    },
    [playVariationAudio, playVariationMove, reviewDisplayFen],
  );

  const handleReviewPromote = useCallback(
    (piece: PromotionPiece) => {
      if (!reviewPending) return;
      const { from, to } = reviewPending;
      setReviewPending(null);
      const move = playVariationMove(from, to, piece);
      if (move) playVariationAudio(move);
    },
    [playVariationAudio, playVariationMove, reviewPending],
  );

  const currentReviewItem =
    reviewingReady && reviewPly >= 1 ? review.plies[reviewPly - 1] : undefined;

  let reviewLastMove: Move | null = null;
  if (reviewingReady) {
    if (review.inVariation && review.variationMoves.length > 0) {
      reviewLastMove = review.variationMoves[review.variationMoves.length - 1];
    } else if (reviewPly >= 1) {
      reviewLastMove = history[reviewPly - 1] ?? null;
    }
  }

  const reviewBadgeOverlay =
    reviewingReady && !review.inVariation && currentReviewItem
      ? {
          square: currentReviewItem.to,
          classification: currentReviewItem.classification,
        }
      : null;

  const reviewBestMoveArrow =
    reviewingReady && review.showBestMoveArrow
      ? review.inVariation
        ? (review.variationEval?.bestMove ?? null)
        : (currentReviewItem?.bestMove ?? null)
      : null;

  const reviewActiveEval = reviewingReady
    ? review.inVariation
      ? review.variationEval
      : (currentReviewItem?.evalAfter ?? null)
    : null;

  return {
    reviewingReady,
    reviewDisplayFen,
    reviewBoardState,
    reviewPending,
    clearReviewPending,
    currentReviewItem,
    reviewLastMove,
    reviewBadgeOverlay,
    reviewBestMoveArrow,
    reviewActiveEval,
    playPlyMoveSound,
    stepReviewTo,
    handleNextError,
    reviewLegalTargets,
    handleReviewMove,
    handleReviewPromote,
    pgnNotice,
    exportPgn,
  };
}
