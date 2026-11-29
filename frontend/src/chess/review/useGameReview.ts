import type { Color, Move } from "chess.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createAnalysisEngine } from "./analysisEngine";
import { classifyGameMove, summarizeReview } from "./classification";
import type {
  AnalysisEngine,
  MatchReviewSummary,
  MoveClassification,
  PositionEvaluation,
  ReviewedPly,
} from "./types";

export type ReviewStatus = "idle" | "analyzing" | "ready" | "error";

const ERROR_TIERS = new Set<MoveClassification>(["inaccuracy", "mistake", "miss", "blunder"]);

export interface UseGameReviewParams {
  history: Move[];
  fens: string[];
  coachMode: boolean;
  playerColor: Color;
  engineFactory?: () => AnalysisEngine;
  movetimeMs?: number;
}

export function isSuboptimalClassification(c: MoveClassification): boolean {
  return ERROR_TIERS.has(c);
}

export function useGameReview({
  history,
  fens,
  coachMode,
  playerColor,
  engineFactory,
  movetimeMs = 150,
}: UseGameReviewParams) {
  const [pliesState, setPliesState] = useState<(ReviewedPly | undefined)[]>([]);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewStatus, setReviewStatus] = useState<ReviewStatus>("idle");
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ completed: number; total: number }>({
    completed: 0,
    total: 0,
  });
  const [reviewPly, setReviewPlyState] = useState(0);
  const [showBestMoveArrow, setShowBestMoveArrow] = useState(true);
  const [coachShowBestArrow, setCoachShowBestArrow] = useState(false);

  const historySignature = history.map((m) => `${m.san}@${m.after}`).join("|");
  const [seenSignature, setSeenSignature] = useState(historySignature);

  if (seenSignature !== historySignature) {
    setSeenSignature(historySignature);
    setCoachShowBestArrow(false);
    setPliesState((prev) => {
      const next: (ReviewedPly | undefined)[] = new Array(history.length);
      for (let i = 0; i < history.length; i++) {
        const existing = prev[i];
        if (existing && existing.fenAfter === history[i].after && existing.san === history[i].san) {
          next[i] = existing;
        }
      }
      return next;
    });
    if (history.length === 0 && reviewOpen) {
      setReviewOpen(false);
      setReviewStatus("idle");
      setReviewError(null);
      setReviewPlyState(0);
    }
  }

  const engineRef = useRef<AnalysisEngine | null>(null);
  const engineFactoryRef = useRef(engineFactory);
  const historyRef = useRef(history);
  const fensRef = useRef(fens);
  const pliesRef = useRef(pliesState);
  const batchAbortRef = useRef<AbortController | null>(null);
  const liveAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    engineFactoryRef.current = engineFactory;
    historyRef.current = history;
    fensRef.current = fens;
    pliesRef.current = pliesState;
  });

  const getEngine = useCallback((): AnalysisEngine => {
    if (!engineRef.current) {
      const factory = engineFactoryRef.current ?? (() => createAnalysisEngine());
      engineRef.current = factory();
    }
    return engineRef.current;
  }, []);

  useEffect(() => {
    return () => {
      batchAbortRef.current?.abort();
      liveAbortRef.current?.abort();
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, []);

  // Live Coach background evaluation whenever coachMode is active and plies are missing.
  useEffect(() => {
    if (!coachMode || reviewOpen || history.length === 0) {
      liveAbortRef.current?.abort();
      liveAbortRef.current = null;
      return;
    }

    const hasMissing = history.some((m, idx) => {
      const ex = pliesState[idx];
      return !ex || ex.fenAfter !== m.after;
    });
    if (!hasMissing) return;

    liveAbortRef.current?.abort();
    const controller = new AbortController();
    liveAbortRef.current = controller;
    const engine = getEngine();

    void (async () => {
      try {
        for (let i = 0; i < history.length; i++) {
          if (controller.signal.aborted) return;
          const move = history[i];
          const existing = pliesRef.current[i];
          if (existing && existing.fenAfter === move.after) continue;

          const fenBefore = fens[i];
          const fenAfter = fens[i + 1];
          const evalBefore = await engine.evaluatePosition({
            fen: fenBefore,
            movetimeMs,
            multiPv: 2,
            signal: controller.signal,
          });
          if (controller.signal.aborted) return;
          const evalAfter = await engine.evaluatePosition({
            fen: fenAfter,
            movetimeMs,
            multiPv: 2,
            signal: controller.signal,
          });
          if (controller.signal.aborted) return;

          // Verify history did not shrink or diverge on this index while Stockfish was searching.
          if (historyRef.current[i]?.after !== move.after) return;

          const prevReviewed = i > 0 ? pliesRef.current[i - 1] ?? null : null;
          const classified = classifyGameMove({
            ply: i + 1,
            fenBefore,
            fenAfter,
            move,
            evalBefore,
            evalAfter,
            prevReviewedPly: prevReviewed,
          });

          setPliesState((curr) => {
            if (historyRef.current[i]?.after !== move.after) return curr;
            const copy = curr.slice(0, historyRef.current.length);
            copy[i] = classified;
            pliesRef.current = copy;
            return copy;
          });
        }
      } catch {
        // Ignore aborts or transient live coach worker hiccups; post-game review has explicit retry.
      }
    })();

    return () => {
      controller.abort();
    };
  }, [coachMode, fens, getEngine, history, historySignature, movetimeMs, pliesState, reviewOpen]);

  const startReview = useCallback(() => {
    const snapHistory = historyRef.current;
    const snapFens = fensRef.current;
    if (snapHistory.length === 0) return;

    liveAbortRef.current?.abort();
    batchAbortRef.current?.abort();

    const controller = new AbortController();
    batchAbortRef.current = controller;

    const total = snapHistory.length;
    const initialDone = snapHistory.reduce((acc, m, idx) => {
      const ex = pliesRef.current[idx];
      return ex && ex.fenAfter === m.after ? acc + 1 : acc;
    }, 0);

    setReviewOpen(true);
    setReviewError(null);
    setShowBestMoveArrow(true);
    setProgress({ completed: initialDone, total });

    if (initialDone === total) {
      setReviewStatus("ready");
      setReviewPlyState(total);
      return;
    }

    setReviewStatus("analyzing");
    const engine = getEngine();

    void (async () => {
      try {
        const working = pliesRef.current.slice(0, total);
        let completed = initialDone;

        for (let i = 0; i < total; i++) {
          if (controller.signal.aborted) return;
          const move = snapHistory[i];
          if (working[i] && working[i]!.fenAfter === move.after) {
            continue;
          }

          const fenBefore = snapFens[i];
          const fenAfter = snapFens[i + 1];
          const evalBefore = await engine.evaluatePosition({
            fen: fenBefore,
            movetimeMs,
            multiPv: 2,
            signal: controller.signal,
          });
          if (controller.signal.aborted) return;
          const evalAfter = await engine.evaluatePosition({
            fen: fenAfter,
            movetimeMs,
            multiPv: 2,
            signal: controller.signal,
          });
          if (controller.signal.aborted) return;

          const classified = classifyGameMove({
            ply: i + 1,
            fenBefore,
            fenAfter,
            move,
            evalBefore,
            evalAfter,
            prevReviewedPly: i > 0 ? working[i - 1] ?? null : null,
          });

          working[i] = classified;
          completed += 1;
          pliesRef.current = working.slice();
          setPliesState(working.slice());
          setProgress({ completed, total });
        }

        if (controller.signal.aborted) return;
        setReviewStatus("ready");
        setReviewPlyState(total);
      } catch (err: unknown) {
        if (controller.signal.aborted || (err instanceof Error && err.name === "AbortError")) {
          return;
        }
        const message =
          err instanceof Error && err.message
            ? err.message
            : "Não foi possível concluir a revisão da partida.";
        setReviewStatus("error");
        setReviewError(message);
      }
    })();
  }, [getEngine, movetimeMs]);

  const cancelReview = useCallback(() => {
    batchAbortRef.current?.abort();
    batchAbortRef.current = null;
    setReviewOpen(false);
    setReviewStatus("idle");
    setReviewError(null);
  }, []);

  const exitReview = useCallback(() => {
    batchAbortRef.current?.abort();
    batchAbortRef.current = null;
    setReviewOpen(false);
    if (reviewStatus === "analyzing") {
      setReviewStatus("idle");
    }
  }, [reviewStatus]);

  const setReviewPly = useCallback(
    (nextPly: number) => {
      const clamped = Math.max(0, Math.min(historyRef.current.length, nextPly));
      setReviewPlyState(clamped);
    },
    [],
  );

  const plies = useMemo(
    () =>
      history.map((m, i) => {
        const ex = pliesState[i];
        return ex && ex.fenAfter === m.after ? ex : undefined;
      }),
    [history, pliesState],
  );

  const summary: MatchReviewSummary = useMemo(() => {
    const valid = plies.filter((p): p is ReviewedPly => Boolean(p));
    return summarizeReview(valid);
  }, [plies]);

  const keyErrorPlies = useMemo(() => {
    const out: number[] = [];
    for (const p of plies) {
      if (p && ERROR_TIERS.has(p.classification)) {
        out.push(p.ply);
      }
    }
    return out;
  }, [plies]);

  const jumpToNextKeyError = useCallback((): number | null => {
    if (keyErrorPlies.length === 0) return null;
    const afterCurrent = keyErrorPlies.find((p) => p > reviewPly);
    const target = afterCurrent ?? keyErrorPlies[0];
    setReviewPlyState(target);
    return target;
  }, [keyErrorPlies, reviewPly]);

  const latestCoachPly: ReviewedPly | null = useMemo(() => {
    if (!coachMode) return null;
    for (let i = plies.length - 1; i >= 0; i--) {
      const p = plies[i];
      if (p && p.color === playerColor) return p;
    }
    for (let i = plies.length - 1; i >= 0; i--) {
      if (plies[i]) return plies[i]!;
    }
    return null;
  }, [coachMode, playerColor, plies]);

  const liveEval: PositionEvaluation | null = useMemo(() => {
    for (let i = plies.length - 1; i >= 0; i--) {
      if (plies[i]) return plies[i]!.evalAfter;
    }
    return null;
  }, [plies]);

  return {
    reviewOpen,
    reviewStatus,
    reviewError,
    progress,
    reviewPly: Math.min(reviewPly, history.length),
    setReviewPly,
    plies,
    summary,
    keyErrorPlies,
    jumpToNextKeyError,
    startReview,
    cancelReview,
    exitReview,
    showBestMoveArrow,
    setShowBestMoveArrow,
    coachShowBestArrow,
    setCoachShowBestArrow,
    latestCoachPly,
    liveEval,
  };
}
