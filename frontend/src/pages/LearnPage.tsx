import { Chess, type Color, type Move, type Square } from "chess.js";
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { useLocation } from "react-router-dom";
import { useSound } from "../audio/soundContext";
import { resolveMoveSound } from "../audio/soundEvents";
import { useAuth } from "../chess/api/authContext";
import { boardSnapshotAtFen } from "../chess/boardSnapshot";
import {
  buildMatchPgn,
  downloadPgnFile,
  parsePgnGame,
  type ParsedPgnGame,
} from "../chess/pgn";
import type { AnalysisEngine } from "../chess/review/types";
import { useGameReview } from "../chess/review/useGameReview";
import type { PendingPromotion, PromotionPiece } from "../chess/useChessGame";
import Board from "../components/Board";
import EvaluationBar from "../components/EvaluationBar";
import GameReviewPanel from "../components/GameReviewPanel";
import MaterialBar from "../components/MaterialBar";
import PuzzleTrainer from "../components/PuzzleTrainer";

const SAMPLE_PGN = `[Event "Exemplo tático"]
[White "Brancas"]
[Black "Pretas"]
[Result "1-0"]

1. e4 e5 2. Nf3 Nc6 3. Bc4 d6 4. Nc3 Bg4 5. Nxe5 Bxd1 6. Bxf7+ Ke7 7. Nd5# 1-0`;

const EMPTY_HISTORY: Move[] = [];
const INITIAL_FENS = [new Chess().fen()];

export interface LearnPageProps {
  analysisEngineFactory?: () => AnalysisEngine;
  analysisMovetimeMs?: number;
}

export default function LearnPage({
  analysisEngineFactory,
  analysisMovetimeMs,
}: LearnPageProps) {
  const location = useLocation();
  const routeState = location.state as {
    matchId?: string;
    pgn?: string;
    playerColor?: Color;
  } | null;
  const routePgn = routeState?.pgn;

  const initialRouteImport = useMemo(() => {
    if (!routePgn) return { parsed: null as ParsedPgnGame | null, error: null as string | null };
    try {
      return { parsed: parsePgnGame(routePgn), error: null };
    } catch (err) {
      return {
        parsed: null,
        error: err instanceof Error ? err.message : "Não foi possível carregar o PGN.",
      };
    }
  }, [routePgn]);

  const { playSound } = useSound();
  const { recordMatchAccuracy } = useAuth();
  const [reviewedMatchId, setReviewedMatchId] = useState<string | null>(
    () => routeState?.matchId ?? null,
  );
  const [activeTab, setActiveTab] = useState<"puzzles" | "pgn">(() =>
    routePgn ? "pgn" : "puzzles",
  );
  const [pgnInput, setPgnInput] = useState(() => routeState?.pgn ?? "");
  const [importError, setImportError] = useState<string | null>(() => initialRouteImport.error);
  const [perspective, setPerspective] = useState<Color>(() => routeState?.playerColor ?? "w");
  const [flipped, setFlipped] = useState(() => routeState?.playerColor === "b");
  const [imported, setImported] = useState<ParsedPgnGame | null>(() => initialRouteImport.parsed);
  const pendingAutoStartRef = useRef(Boolean(initialRouteImport.parsed));
  const [reviewPending, setReviewPending] = useState<PendingPromotion | null>(null);
  const [pgnNotice, setPgnNotice] = useState(false);

  const history = imported ? imported.history : EMPTY_HISTORY;
  const fens = imported ? imported.fens : INITIAL_FENS;

  const review = useGameReview({
    history,
    fens,
    coachMode: false,
    playerColor: perspective,
    engineFactory: analysisEngineFactory,
    movetimeMs: analysisMovetimeMs,
  });

  useEffect(() => {
    if (!pgnNotice) return;
    const timer = window.setTimeout(() => setPgnNotice(false), 2500);
    return () => window.clearTimeout(timer);
  }, [pgnNotice]);

  useEffect(() => {
    if (!imported || !pendingAutoStartRef.current) return;
    pendingAutoStartRef.current = false;
    review.startReview();
  }, [imported, review]);

  const savedReviewKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (
      !reviewedMatchId ||
      review.reviewStatus !== "ready" ||
      (review.summary.whiteAccuracy === null && review.summary.blackAccuracy === null)
    ) {
      return;
    }
    const key = `${reviewedMatchId}:${review.summary.whiteAccuracy}:${review.summary.blackAccuracy}`;
    if (savedReviewKeyRef.current === key) return;
    savedReviewKeyRef.current = key;
    recordMatchAccuracy(reviewedMatchId, {
      white: review.summary.whiteAccuracy,
      black: review.summary.blackAccuracy,
    });
  }, [recordMatchAccuracy, review.reviewStatus, review.summary, reviewedMatchId]);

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
          mode: "local",
          playerColor: perspective,
        }),
      );
    },
    [fens, history, perspective, playSound],
  );

  const {
    reviewOpen,
    reviewPly,
    reviewStatus,
    setReviewPly,
    exitReview,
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

  useEffect(() => {
    if (!reviewOpen || reviewStatus !== "ready") return;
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
  }, [history.length, reviewOpen, reviewPly, reviewStatus, stepReviewTo]);

  const handleImportSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const parsed = parsePgnGame(pgnInput);
      setImportError(null);
      setReviewedMatchId(null);
      setFlipped(perspective === "b");
      setReviewPending(null);
      pendingAutoStartRef.current = true;
      setImported(parsed);
    } catch (err: unknown) {
      setImportError(err instanceof Error ? err.message : "Não foi possível ler o PGN.");
    }
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setPgnInput(reader.result);
        setImportError(null);
      }
    };
    reader.readAsText(file);
  };

  const handleResetImport = () => {
    exitReview();
    pendingAutoStartRef.current = false;
    setReviewedMatchId(null);
    setImported(null);
    setReviewPending(null);
    setImportError(null);
  };

  const handleExportPgn = useCallback(() => {
    if (!imported) return;
    const pgn = buildMatchPgn({
      history: imported.history,
      initialFen: imported.fens[0],
      headers: imported.headers,
    });
    downloadPgnFile(pgn, "partida-revisada.pgn");
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(pgn).catch(() => {});
    }
    setPgnNotice(true);
  }, [imported]);

  const reviewingReady = review.reviewOpen && review.reviewStatus === "ready";
  const displayFen = useMemo(() => {
    if (!imported) return INITIAL_FENS[0];
    if (reviewingReady && review.inVariation && review.variationFens.length > 0) {
      return review.variationFens[review.variationFens.length - 1];
    }
    if (reviewingReady) {
      return fens[review.reviewPly] ?? fens[fens.length - 1];
    }
    return fens[fens.length - 1];
  }, [fens, imported, review.inVariation, review.reviewPly, review.variationFens, reviewingReady]);

  const boardState = useMemo(() => boardSnapshotAtFen(displayFen), [displayFen]);

  const reviewLegalTargets = useCallback(
    (from: Square): Move[] => new Chess(displayFen).moves({ square: from, verbose: true }),
    [displayFen],
  );

  const playVariationAudio = useCallback(
    (move: Move) => {
      const nextGame = new Chess(move.after);
      playSound(
        resolveMoveSound({
          move,
          inCheck: nextGame.inCheck(),
          gameOver: nextGame.isGameOver(),
          mode: "local",
          playerColor: perspective,
        }),
      );
    },
    [perspective, playSound],
  );

  const handleReviewMove = useCallback(
    (from: Square, to: Square): boolean => {
      if (!reviewingReady) return false;
      const g = new Chess(displayFen);
      const matching = g.moves({ square: from, verbose: true }).filter((m) => m.to === to);
      if (matching.length === 0) return false;
      if (matching.some((m) => m.promotion)) {
        setReviewPending({ from, to });
        return true;
      }
      const move = review.playVariationMove(from, to);
      if (!move) return false;
      playVariationAudio(move);
      return true;
    },
    [displayFen, playVariationAudio, review, reviewingReady],
  );

  const handleReviewPromote = useCallback(
    (piece: PromotionPiece) => {
      if (!reviewPending) return;
      const { from, to } = reviewPending;
      setReviewPending(null);
      const move = review.playVariationMove(from, to, piece);
      if (move) playVariationAudio(move);
    },
    [playVariationAudio, review, reviewPending],
  );

  const currentReviewItem =
    reviewingReady && review.reviewPly >= 1
      ? review.plies[review.reviewPly - 1]
      : undefined;

  let displayLastMove: Move | null = null;
  if (reviewingReady) {
    if (review.inVariation && review.variationMoves.length > 0) {
      displayLastMove = review.variationMoves[review.variationMoves.length - 1];
    } else if (review.reviewPly >= 1) {
      displayLastMove = history[review.reviewPly - 1] ?? null;
    }
  } else if (history.length > 0) {
    displayLastMove = history[history.length - 1];
  }

  const badgeOverlay =
    reviewingReady && !review.inVariation && currentReviewItem
      ? {
          square: currentReviewItem.to,
          classification: currentReviewItem.classification,
        }
      : null;

  const bestMoveArrow =
    reviewingReady && review.showBestMoveArrow
      ? review.inVariation
        ? review.variationEval?.bestMove ?? null
        : currentReviewItem?.bestMove ?? null
      : null;

  const activeEval = reviewingReady
    ? review.inVariation
      ? review.variationEval
      : currentReviewItem?.evalAfter ?? null
    : null;

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-3 py-4 sm:gap-6 sm:px-6 sm:py-8">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold sm:text-3xl">Aprender</h1>
          <p className="text-sm text-ink-soft">
            Pratique táticas, aberturas e finais ou importe partidas em PGN para revisar com o Coach.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div role="tablist" aria-label="Modos de aprendizado" className="flex gap-1.5">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "puzzles"}
              onClick={() => setActiveTab("puzzles")}
              className={`min-h-10 rounded-sm border-2 border-line px-3 py-1.5 text-sm font-bold transition-colors ${
                activeTab === "puzzles"
                  ? "bg-accent text-accent-ink"
                  : "bg-paper text-ink hover:bg-surface-strong"
              }`}
            >
              Quebra-cabeças e Treino
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "pgn"}
              onClick={() => setActiveTab("pgn")}
              className={`min-h-10 rounded-sm border-2 border-line px-3 py-1.5 text-sm font-bold transition-colors ${
                activeTab === "pgn"
                  ? "bg-accent text-accent-ink"
                  : "bg-paper text-ink hover:bg-surface-strong"
              }`}
            >
              Revisar PGN
            </button>
          </div>
          {pgnNotice && (
            <span
              role="status"
              aria-live="polite"
              className="rounded-sm border-2 border-line bg-surface px-3 py-1.5 text-xs font-semibold"
            >
              PGN exportado!
            </span>
          )}
        </div>
      </header>

      {activeTab === "puzzles" ? (
        <PuzzleTrainer />
      ) : !imported ? (
        <section
          aria-labelledby="import-pgn-title"
          className="grid max-w-3xl gap-4 rounded-sm border-2 border-line bg-surface p-4 sm:p-6"
        >
          <div className="grid gap-1">
            <h2 id="import-pgn-title" className="font-display text-xl font-bold">
              Importar PGN para revisão
            </h2>
            <p className="text-sm text-ink-soft">
              Cole o texto PGN abaixo ou carregue um arquivo <span className="font-mono">.pgn</span>.
            </p>
          </div>

          <form onSubmit={handleImportSubmit} className="grid gap-4">
            <div className="grid gap-1.5">
              <label htmlFor="pgn-textarea" className="text-sm font-semibold">
                Notação PGN
              </label>
              <textarea
                id="pgn-textarea"
                rows={7}
                value={pgnInput}
                onChange={(e) => {
                  setPgnInput(e.target.value);
                  if (importError) setImportError(null);
                }}
                placeholder="1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 ..."
                className="w-full rounded-sm border-2 border-line bg-paper p-3 font-mono text-sm text-ink focus-visible:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex min-h-11 items-center rounded-sm border-2 border-line bg-paper px-3 py-1.5 text-sm font-semibold hover:bg-surface-strong active:translate-y-px">
                Carregar arquivo .pgn
                <input
                  type="file"
                  accept=".pgn,.txt,application/x-chess-pgn,text/plain"
                  onChange={handleFileChange}
                  className="sr-only"
                />
              </label>

              <button
                type="button"
                onClick={() => {
                  setPgnInput(SAMPLE_PGN);
                  setImportError(null);
                }}
                className="min-h-11 rounded-sm border-2 border-line bg-paper px-3 py-1.5 text-sm font-semibold hover:bg-surface-strong active:translate-y-px"
              >
                Carregar exemplo
              </button>

              <fieldset className="flex items-center gap-2 rounded-sm border-2 border-line bg-paper px-3 py-1.5 text-sm">
                <legend className="sr-only">Perspectiva do tabuleiro</legend>
                <span className="font-semibold text-ink-soft">Ver de:</span>
                <label className="inline-flex items-center gap-1 font-semibold">
                  <input
                    type="radio"
                    name="learn-perspective"
                    checked={perspective === "w"}
                    onChange={() => setPerspective("w")}
                  />
                  Brancas
                </label>
                <label className="inline-flex items-center gap-1 font-semibold">
                  <input
                    type="radio"
                    name="learn-perspective"
                    checked={perspective === "b"}
                    onChange={() => setPerspective("b")}
                  />
                  Pretas
                </label>
              </fieldset>
            </div>

            {importError && (
              <p
                role="alert"
                className="rounded-sm border-2 border-line bg-paper px-3 py-2 text-sm font-semibold"
              >
                {importError}
              </p>
            )}

            <div>
              <button
                type="submit"
                className="min-h-11 rounded-sm border-2 border-line bg-accent px-5 py-2 font-display text-base font-bold text-accent-ink hover:opacity-95 active:translate-y-px"
              >
                Revisar com o Coach
              </button>
            </div>
          </form>
        </section>
      ) : (
        <div className="grid items-start gap-4 sm:gap-6 lg:grid-cols-[minmax(0,42rem)_minmax(20rem,1fr)]">
          <div className="mx-auto grid w-full max-w-[min(40rem,calc(100dvh-12rem))] min-w-0 gap-2 lg:max-w-none lg:grid-cols-[2rem_minmax(0,1fr)] lg:items-stretch lg:gap-3">
            <div className="lg:hidden">
              <EvaluationBar
                evaluation={activeEval}
                flipped={flipped}
                orientation="horizontal"
              />
            </div>
            <div className="hidden lg:flex">
              <EvaluationBar
                evaluation={activeEval}
                flipped={flipped}
                orientation="vertical"
              />
            </div>

            <div className="grid min-w-0 gap-1">
              <MaterialBar rows={boardState.rows} color={flipped ? "w" : "b"} />
              <Board
                rows={boardState.rows}
                turn={boardState.turn}
                flipped={flipped}
                interactive={reviewingReady}
                lastMove={displayLastMove}
                kingInCheck={boardState.kingInCheck}
                pending={reviewingReady ? reviewPending : null}
                legalTargets={reviewLegalTargets}
                onMove={handleReviewMove}
                onPromote={handleReviewPromote}
                onCancelPromotion={() => setReviewPending(null)}
                onIllegalMove={() => playSound("illegal")}
                badgeOverlay={badgeOverlay}
                bestMoveArrow={bestMoveArrow}
              />
              <MaterialBar rows={boardState.rows} color={flipped ? "b" : "w"} />
            </div>
          </div>

          <aside className="grid min-w-0 gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-sm border-2 border-line bg-surface px-3 py-2 text-sm">
              <span className="font-display font-bold">
                {imported.white} vs {imported.black}
              </span>
              <span className="rounded-sm border border-line bg-paper px-2 py-0.5 font-mono text-xs font-bold">
                {imported.result}
              </span>
            </div>

            {review.reviewOpen ? (
              <GameReviewPanel
                status={review.reviewStatus}
                error={review.reviewError}
                progress={review.progress}
                history={history}
                plies={review.plies}
                summary={review.summary}
                reviewPly={review.reviewPly}
                hasKeyErrors={review.keyErrorPlies.length > 0}
                showBestArrow={review.showBestMoveArrow}
                onSelectPly={(ply) => stepReviewTo(ply, ply > review.reviewPly)}
                onStepTo={stepReviewTo}
                onNextError={() => {
                  const prevPly = review.reviewPly;
                  const nextPly = review.jumpToNextKeyError();
                  if (nextPly !== null && nextPly > prevPly) {
                    playPlyMoveSound(nextPly);
                  }
                }}
                onToggleBestArrow={() => review.setShowBestMoveArrow((v) => !v)}
                onFlipBoard={() => setFlipped((f) => !f)}
                onRetryReview={review.startReview}
                onCancelReview={handleResetImport}
                onExitReview={handleResetImport}
                onNewMatch={handleResetImport}
                newMatchLabel="Importar PGN"
                onExportPgn={handleExportPgn}
                inVariation={review.inVariation}
                variationMoves={review.variationMoves}
                variationEval={review.variationEval}
                variationAnalyzing={review.variationAnalyzing}
                onStepVariationBack={review.stepVariationBack}
                onExitVariation={review.exitVariation}
              />
            ) : (
              <div className="grid gap-2 rounded-sm border-2 border-line bg-surface p-4">
                <button
                  type="button"
                  onClick={review.startReview}
                  className="min-h-11 rounded-sm border-2 border-line bg-accent px-4 py-2 font-display text-base font-bold text-accent-ink hover:opacity-95 active:translate-y-px"
                >
                  Iniciar revisão do Coach
                </button>
                <button
                  type="button"
                  onClick={handleResetImport}
                  className="min-h-11 rounded-sm border-2 border-line bg-paper px-3 py-1.5 text-sm font-semibold hover:bg-surface-strong active:translate-y-px"
                >
                  Importar outro PGN
                </button>
              </div>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
