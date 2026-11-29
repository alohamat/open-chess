import { Chess, type Color, type Move, type Square } from "chess.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PromotionPiece } from "../useChessGame";
import { DEFAULT_ANALYSIS_MOVETIME_MS, createAnalysisEngine } from "./analysisEngine";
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

function makePlyKey(idx: number, move: Pick<Move, "san" | "after">): string {
  return `${idx}:${move.san}@${move.after}`;
}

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
  movetimeMs = DEFAULT_ANALYSIS_MOVETIME_MS,
}: UseGameReviewParams) {
  const [evaluatedMap, setEvaluatedMap] = useState<ReadonlyMap<string, ReviewedPly>>(
    () => new Map(),
  );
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
  const [isAnalyzingLive, setIsAnalyzingLive] = useState(false);
  const [variationBasePly, setVariationBasePly] = useState<number | null>(null);
  const [variationMoves, setVariationMoves] = useState<Move[]>([]);
  const [variationFens, setVariationFens] = useState<string[]>([]);
  const [variationEval, setVariationEval] = useState<PositionEvaluation | null>(null);
  const [variationAnalyzing, setVariationAnalyzing] = useState(false);

  const historySignature = history.map((m, idx) => makePlyKey(idx, m)).join("|");
  const [seenSignature, setSeenSignature] = useState(historySignature);

  if (seenSignature !== historySignature) {
    setSeenSignature(historySignature);
    setCoachShowBestArrow(false);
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
  const evaluatedMapRef = useRef<Map<string, ReviewedPly>>(new Map());
  const batchAbortRef = useRef<AbortController | null>(null);
  const liveAbortRef = useRef<AbortController | null>(null);
  const prewarmAbortRef = useRef<AbortController | null>(null);
  const variationAbortRef = useRef<AbortController | null>(null);
  const liveRunningRef = useRef(false);
  const liveMoveSigsRef = useRef<string[]>([]);
  const movetimeRef = useRef(movetimeMs);

  useEffect(() => {
    engineFactoryRef.current = engineFactory;
    historyRef.current = history;
    fensRef.current = fens;
    movetimeRef.current = movetimeMs;
  });

  // Prune stale evaluations whenever history shrinks or diverges (undo / new match).
  useEffect(() => {
    const validKeys = new Set(historyRef.current.map((m, idx) => makePlyKey(idx, m)));
    let removed = false;
    for (const key of evaluatedMapRef.current.keys()) {
      if (!validKeys.has(key)) {
        evaluatedMapRef.current.delete(key);
        removed = true;
      }
    }
    if (removed) {
      setEvaluatedMap(new Map(evaluatedMapRef.current));
    }
  }, [historySignature]);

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
      prewarmAbortRef.current?.abort();
      variationAbortRef.current?.abort();
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, []);

  // Pre-warm initial position when Coach Mode starts so move 1 evaluates in a single pass.
  const initialFen = fens[0];
  useEffect(() => {
    if (!coachMode || reviewOpen || history.length > 0 || !initialFen) {
      prewarmAbortRef.current?.abort();
      prewarmAbortRef.current = null;
      return;
    }
    const controller = new AbortController();
    prewarmAbortRef.current = controller;
    void getEngine()
      .evaluatePosition({
        fen: initialFen,
        movetimeMs: movetimeRef.current,
        multiPv: 2,
        signal: controller.signal,
      })
      .catch(() => {
        /* ignore prewarm aborts */
      });
    return () => {
      controller.abort();
      if (prewarmAbortRef.current === controller) {
        prewarmAbortRef.current = null;
      }
    };
  }, [coachMode, getEngine, history.length, initialFen, reviewOpen]);

  // Live Coach background evaluation whenever coachMode is active and plies are missing.
  useEffect(() => {
    if (!coachMode || reviewOpen || historyRef.current.length === 0) {
      liveAbortRef.current?.abort();
      liveAbortRef.current = null;
      liveRunningRef.current = false;
      liveMoveSigsRef.current = [];
      setIsAnalyzingLive(false);
      return;
    }

    const nextSigs = historyRef.current.map((m, idx) => makePlyKey(idx, m));
    const prevSigs = liveMoveSigsRef.current;
    const shrunkOrDiverged =
      nextSigs.length < prevSigs.length ||
      prevSigs.some((sig, idx) => nextSigs[idx] !== sig);
    liveMoveSigsRef.current = nextSigs;

    if (shrunkOrDiverged) {
      liveAbortRef.current?.abort();
      liveAbortRef.current = null;
      liveRunningRef.current = false;
    }

    const hasMissing = nextSigs.some((key) => !evaluatedMapRef.current.has(key));
    if (!hasMissing) {
      setIsAnalyzingLive(false);
      return;
    }
    if (liveRunningRef.current) return;

    const controller = new AbortController();
    liveAbortRef.current = controller;
    liveRunningRef.current = true;
    setIsAnalyzingLive(true);
    const engine = getEngine();

    void (async () => {
      const attemptedInLoop = new Set<string>();
      try {
        while (!controller.signal.aborted) {
          const curHistory = historyRef.current;
          const curFens = fensRef.current;
          let targetIdx = -1;
          let targetKey = "";
          for (let i = 0; i < curHistory.length; i++) {
            const key = makePlyKey(i, curHistory[i]);
            if (!evaluatedMapRef.current.has(key) && !attemptedInLoop.has(key)) {
              targetIdx = i;
              targetKey = key;
              break;
            }
          }
          if (targetIdx === -1) break;
          attemptedInLoop.add(targetKey);

          const move = curHistory[targetIdx];
          const fenBefore = curFens[targetIdx];
          const fenAfter = curFens[targetIdx + 1];
          const evalBefore = await engine.evaluatePosition({
            fen: fenBefore,
            movetimeMs: movetimeRef.current,
            multiPv: 2,
            signal: controller.signal,
          });
          if (controller.signal.aborted) return;
          const evalAfter = await engine.evaluatePosition({
            fen: fenAfter,
            movetimeMs: movetimeRef.current,
            multiPv: 2,
            signal: controller.signal,
          });
          if (controller.signal.aborted) return;

          if (
            !historyRef.current[targetIdx] ||
            makePlyKey(targetIdx, historyRef.current[targetIdx]) !== targetKey
          ) {
            return;
          }

          const prevKey =
            targetIdx > 0 ? makePlyKey(targetIdx - 1, historyRef.current[targetIdx - 1]) : null;
          const prevReviewed = prevKey ? evaluatedMapRef.current.get(prevKey) ?? null : null;
          const classified = classifyGameMove({
            ply: targetIdx + 1,
            fenBefore,
            fenAfter,
            move,
            evalBefore,
            evalAfter,
            prevReviewedPly: prevReviewed,
          });

          evaluatedMapRef.current.set(targetKey, classified);
          setEvaluatedMap(new Map(evaluatedMapRef.current));
        }
      } catch {
        // Ignore aborts or transient live coach worker hiccups; post-game review has explicit retry.
      } finally {
        if (liveAbortRef.current === controller) {
          liveAbortRef.current = null;
          liveRunningRef.current = false;
          setIsAnalyzingLive(false);
        }
      }
    })();
  }, [coachMode, getEngine, historySignature, reviewOpen]);

  const startReview = useCallback(() => {
    const snapHistory = historyRef.current;
    const snapFens = fensRef.current;
    if (snapHistory.length === 0) return;

    prewarmAbortRef.current?.abort();
    prewarmAbortRef.current = null;
    liveAbortRef.current?.abort();
    liveAbortRef.current = null;
    liveRunningRef.current = false;
    setIsAnalyzingLive(false);
    batchAbortRef.current?.abort();

    const controller = new AbortController();
    batchAbortRef.current = controller;

    const total = snapHistory.length;
    const initialDone = snapHistory.reduce(
      (acc, m, idx) => (evaluatedMapRef.current.has(makePlyKey(idx, m)) ? acc + 1 : acc),
      0,
    );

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
        let completed = initialDone;

        for (let i = 0; i < total; i++) {
          if (controller.signal.aborted) return;
          const move = snapHistory[i];
          const key = makePlyKey(i, move);
          if (evaluatedMapRef.current.has(key)) {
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

          const prevKey = i > 0 ? makePlyKey(i - 1, snapHistory[i - 1]) : null;
          const classified = classifyGameMove({
            ply: i + 1,
            fenBefore,
            fenAfter,
            move,
            evalBefore,
            evalAfter,
            prevReviewedPly: prevKey ? evaluatedMapRef.current.get(prevKey) ?? null : null,
          });

          evaluatedMapRef.current.set(key, classified);
          completed += 1;
          setEvaluatedMap(new Map(evaluatedMapRef.current));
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

  const exitVariation = useCallback(() => {
    variationAbortRef.current?.abort();
    variationAbortRef.current = null;
    setVariationBasePly(null);
    setVariationMoves([]);
    setVariationFens([]);
    setVariationEval(null);
    setVariationAnalyzing(false);
  }, []);

  const evaluateVariationFen = useCallback(
    (fen: string) => {
      variationAbortRef.current?.abort();
      const ctrl = new AbortController();
      variationAbortRef.current = ctrl;
      setVariationAnalyzing(true);
      void (async () => {
        try {
          const ev = await getEngine().evaluatePosition({
            fen,
            movetimeMs: movetimeRef.current,
            multiPv: 2,
            signal: ctrl.signal,
          });
          if (!ctrl.signal.aborted) {
            setVariationEval(ev);
          }
        } catch {
          // Ignore aborted or transient variation analysis errors.
        } finally {
          if (!ctrl.signal.aborted) {
            setVariationAnalyzing(false);
          }
        }
      })();
    },
    [getEngine],
  );

  const playVariationMove = useCallback(
    (from: Square, to: Square, promotion?: PromotionPiece): Move | null => {
      const inVar = variationBasePly !== null && variationMoves.length > 0;
      const baseFen = inVar
        ? variationFens[variationFens.length - 1]
        : (fensRef.current[reviewPly] ?? fensRef.current[fensRef.current.length - 1]);
      if (!baseFen) return null;
      const g = new Chess(baseFen);
      let move: Move | null = null;
      try {
        move = g.move({ from, to, ...(promotion ? { promotion } : {}) });
      } catch {
        return null;
      }
      if (!move) return null;

      if (!inVar) {
        setVariationBasePly(reviewPly);
        setVariationMoves([move]);
        setVariationFens([baseFen, move.after]);
      } else {
        setVariationMoves((prev) => [...prev, move!]);
        setVariationFens((prev) => [...prev, move!.after]);
      }
      setVariationEval(null);
      evaluateVariationFen(move.after);
      return move;
    },
    [evaluateVariationFen, reviewPly, variationBasePly, variationFens, variationMoves.length],
  );

  const stepVariationBack = useCallback(() => {
    if (variationBasePly === null || variationMoves.length === 0) return;
    if (variationMoves.length <= 1) {
      exitVariation();
      return;
    }
    const nextMoves = variationMoves.slice(0, -1);
    const nextFens = variationFens.slice(0, -1);
    setVariationMoves(nextMoves);
    setVariationFens(nextFens);
    setVariationEval(null);
    evaluateVariationFen(nextFens[nextFens.length - 1]);
  }, [evaluateVariationFen, exitVariation, variationBasePly, variationFens, variationMoves]);

  const cancelReview = useCallback(() => {
    batchAbortRef.current?.abort();
    batchAbortRef.current = null;
    exitVariation();
    setReviewOpen(false);
    setReviewStatus("idle");
    setReviewError(null);
  }, [exitVariation]);

  const exitReview = useCallback(() => {
    batchAbortRef.current?.abort();
    batchAbortRef.current = null;
    exitVariation();
    setReviewOpen(false);
    if (reviewStatus === "analyzing") {
      setReviewStatus("idle");
    }
  }, [exitVariation, reviewStatus]);

  const setReviewPly = useCallback(
    (nextPly: number) => {
      exitVariation();
      const clamped = Math.max(0, Math.min(historyRef.current.length, nextPly));
      setReviewPlyState(clamped);
    },
    [exitVariation],
  );

  const plies = useMemo(
    () => history.map((m, i) => evaluatedMap.get(makePlyKey(i, m))),
    [evaluatedMap, history],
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
    exitVariation();
    const afterCurrent = keyErrorPlies.find((p) => p > reviewPly);
    const target = afterCurrent ?? keyErrorPlies[0];
    setReviewPlyState(target);
    return target;
  }, [exitVariation, keyErrorPlies, reviewPly]);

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

  const latestBotPly: ReviewedPly | null = useMemo(() => {
    if (!coachMode) return null;
    for (let i = plies.length - 1; i >= 0; i--) {
      const p = plies[i];
      if (p && p.color !== playerColor) return p;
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
    latestBotPly,
    liveEval,
    isAnalyzingLive,
    inVariation: variationBasePly !== null && variationMoves.length > 0,
    variationBasePly,
    variationMoves,
    variationFens,
    variationEval,
    variationAnalyzing,
    playVariationMove,
    stepVariationBack,
    exitVariation,
  };
}
