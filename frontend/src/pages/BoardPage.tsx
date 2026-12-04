import { Chess, type Move, type Square } from "chess.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useInRouterContext } from "react-router-dom";
import { useSound } from "../audio/soundContext";
import { resolveMoveSound } from "../audio/soundEvents";
import { boardSnapshotAtFen } from "../chess/boardSnapshot";
import { readAutoFlip2P } from "../chess/boardSettings";
import { useCoachSettings } from "../chess/coachSettingsContext";
import { useAuth } from "../chess/api/authContext";
import type { SavedMatch } from "../chess/matchHistory";
import { extractRoomCode } from "../chess/multiplayer/types";
import { buildMatchPgn, downloadPgnFile } from "../chess/pgn";
import { COLOR_NAME } from "../chess/pieces";
import { useGameReview } from "../chess/review/useGameReview";
import {
  useChessGame,
  type BotStatus,
  type GameStatus,
  type MatchConfig,
  type PendingPromotion,
  type PromotionPiece,
  type UseChessGameOptions,
} from "../chess/useChessGame";
import Board from "../components/Board";
import ChessClock from "../components/ChessClock";
import ClassificationBadge from "../components/ClassificationBadge";
import CoachCard from "../components/CoachCard";
import EvaluationBar from "../components/EvaluationBar";
import GameReviewPanel from "../components/GameReviewPanel";
import MatchSetupPanel from "../components/MatchSetupPanel";
import MaterialBar from "../components/MaterialBar";
import { SoundOffIcon, SoundOnIcon } from "../layout/icons";

const buttonClass =
  "min-h-11 rounded-sm border-2 border-line bg-paper px-3 py-1.5 font-semibold hover:bg-surface active:translate-y-px active:bg-surface-strong disabled:border-ink-soft/40 disabled:bg-transparent disabled:text-ink-soft/60 disabled:hover:bg-transparent";

interface BoardPageProps {
  gameOptions?: UseChessGameOptions;
}

function formatGameStatusText(
  status: GameStatus,
  botStatus: BotStatus,
  coachActive: boolean,
): string {
  if (status.kind === "checkmate") {
    return `Xeque-mate. Vitória das ${COLOR_NAME[status.winner]}.`;
  }
  if (status.kind === "resigned") {
    return `Vitória das ${COLOR_NAME[status.winner]} por desistência.`;
  }
  if (status.kind === "timeout") {
    return `Tempo esgotado. Vitória das ${COLOR_NAME[status.winner]}.`;
  }
  if (status.kind === "draw") {
    return `Empate: ${status.reason}.`;
  }
  if (botStatus === "loading") {
    return "Carregando Stockfish...";
  }
  if (botStatus === "thinking") {
    return coachActive ? "Treinador pensando..." : "Stockfish pensando...";
  }
  if (status.check) {
    return `Xeque! Vez das ${COLOR_NAME[status.turn]}.`;
  }
  return `Vez das ${COLOR_NAME[status.turn]}.`;
}

function resolveSavedResult(status: GameStatus): SavedMatch["result"] {
  if (status.kind === "draw") return "1/2-1/2";
  if (status.kind === "checkmate" || status.kind === "resigned" || status.kind === "timeout") {
    return status.winner === "w" ? "1-0" : "0-1";
  }
  return "1/2-1/2";
}

function resolveResultReason(status: GameStatus): string {
  switch (status.kind) {
    case "checkmate":
      return "Xeque-mate";
    case "resigned":
      return "Desistência";
    case "timeout":
      return "Tempo esgotado";
    case "draw":
      return status.reason;
    default:
      return "Finalizada";
  }
}

function resolveOpponentLabel(config: MatchConfig, roomCode: string | null): string {
  if (config.mode === "local") return "2 jogadores";
  if (config.mode === "online") return roomCode ? `Sala ${roomCode}` : "Sala privada";
  const elo = config.difficulty.mode === "max" ? "Máximo" : `${config.difficulty.elo} Elo`;
  return config.coachMode ? `Bot treinador (${elo})` : `Stockfish (${elo})`;
}

export default function BoardPage({ gameOptions }: BoardPageProps) {
  const inRouter = useInRouterContext();
  const initialRoomCode = useMemo(() => {
    if (typeof window === "undefined") return "";
    const param = new URLSearchParams(window.location.search).get("room");
    return param ? (extractRoomCode(param) ?? "") : "";
  }, []);

  const { soundEnabled, toggleSound, playSound } = useSound();
  const { coachMoveDelayMs } = useCoachSettings();
  const { user, recordMatch, recordMatchAccuracy } = useAuth();
  const chess = useChessGame({
    ...gameOptions,
    coachMoveDelayMs: gameOptions?.coachMoveDelayMs ?? coachMoveDelayMs,
    onSound: (cue) => {
      playSound(cue);
      gameOptions?.onSound?.(cue);
    },
  });
  const { status, history, fens, botStatus, botError } = chess;

  const joinedFromUrlRef = useRef(false);
  useEffect(() => {
    if (!initialRoomCode || joinedFromUrlRef.current) return;
    joinedFromUrlRef.current = true;
    chess.joinPrivateRoom(initialRoomCode);
  }, [chess, initialRoomCode]);

  const coachActive =
    chess.config.mode === "bot" && chess.config.coachMode && !chess.setupOpen;

  const review = useGameReview({
    history,
    fens,
    coachMode: coachActive,
    playerColor: chess.playerColor,
    engineFactory: gameOptions?.analysisEngineFactory,
    movetimeMs: gameOptions?.analysisMovetimeMs,
  });

  const autoFlip2P = readAutoFlip2P();
  const effectiveFlipped =
    chess.config.mode === "local" && autoFlip2P && !review.reviewOpen && !chess.setupOpen
      ? chess.turn === "b"
      : chess.flipped;

  const [confirmingResign, setConfirmingResign] = useState(false);
  const [pgnNotice, setPgnNotice] = useState(false);
  const [reviewPending, setReviewPending] = useState<PendingPromotion | null>(null);
  const disarmKey = `${chess.matchStarted}:${history.length}:${chess.setupOpen}:${status.kind}`;
  const [seenDisarmKey, setSeenDisarmKey] = useState(disarmKey);
  if (seenDisarmKey !== disarmKey) {
    setSeenDisarmKey(disarmKey);
    if (confirmingResign) {
      setConfirmingResign(false);
    }
  }

  useEffect(() => {
    if (!confirmingResign) return;
    const timer = window.setTimeout(() => setConfirmingResign(false), 4000);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setConfirmingResign(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [confirmingResign]);

  useEffect(() => {
    if (!pgnNotice) return;
    const timer = window.setTimeout(() => setPgnNotice(false), 2500);
    return () => window.clearTimeout(timer);
  }, [pgnNotice]);

  const savedMatchIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (status.kind === "playing" || history.length === 0) return;
    if (savedMatchIdRef.current === chess.matchId) return;
    savedMatchIdRef.current = chess.matchId;

    const pgn = buildMatchPgn({
      history,
      initialFen: fens[0],
      status,
      config: chess.config,
      playerColor: chess.playerColor,
    });

    const selfLabel = user?.username ?? "Você";

    const whiteName =
      chess.config.mode === "bot"
        ? chess.playerColor === "w"
          ? selfLabel
          : chess.config.coachMode
            ? "Bot treinador"
            : "Stockfish"
        : chess.config.mode === "online"
          ? chess.playerColor === "w"
            ? selfLabel
            : "Oponente"
          : "Brancas";

    const blackName =
      chess.config.mode === "bot"
        ? chess.playerColor === "b"
          ? selfLabel
          : chess.config.coachMode
            ? "Bot treinador"
            : "Stockfish"
        : chess.config.mode === "online"
          ? chess.playerColor === "b"
            ? selfLabel
            : "Oponente"
          : "Pretas";

    recordMatch({
      id: chess.matchId,
      playedAt: new Date().toISOString(),
      mode: chess.config.mode,
      opponentLabel: resolveOpponentLabel(chess.config, chess.roomState.code),
      playerColor: chess.playerColor,
      whiteName,
      blackName,
      result: resolveSavedResult(status),
      resultReason: resolveResultReason(status),
      timeControl: chess.config.timeControl.label,
      movesCount: Math.ceil(history.length / 2),
      accuracy: review.summary
        ? {
            white: review.summary.whiteAccuracy,
            black: review.summary.blackAccuracy,
          }
        : null,
      pgn,
    });
  }, [
    chess.config,
    chess.matchId,
    chess.playerColor,
    chess.roomState.code,
    fens,
    history,
    recordMatch,
    review.summary,
    status,
    user?.username,
  ]);

  const recordedAccuracyKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!review.summary || status.kind === "playing" || history.length === 0) return;
    const key = `${chess.matchId}:${review.summary.whiteAccuracy}:${review.summary.blackAccuracy}`;
    if (recordedAccuracyKeyRef.current === key) return;
    recordedAccuracyKeyRef.current = key;
    recordMatchAccuracy(chess.matchId, {
      white: review.summary.whiteAccuracy,
      black: review.summary.blackAccuracy,
    });
  }, [chess.matchId, history.length, recordMatchAccuracy, review.summary, status.kind]);

  const handleExportPgn = useCallback(() => {
    if (history.length === 0) return;
    const pgn = buildMatchPgn({
      history,
      initialFen: fens[0],
      status,
      config: chess.config,
      playerColor: chess.playerColor,
    });
    downloadPgnFile(pgn);
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(pgn).catch(() => {});
    }
    setPgnNotice(true);
  }, [chess.config, chess.playerColor, fens, history, status]);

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
          mode: chess.config.mode,
          playerColor: chess.playerColor,
        }),
      );
    },
    [chess.config.mode, chess.playerColor, fens, history, playSound],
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
      if (e.key === "Escape") {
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
    exitReview,
    history.length,
    reviewOpen,
    reviewPly,
    reviewStatus,
    stepReviewTo,
  ]);

  const over = status.kind !== "playing";
  const statusText = formatGameStatusText(status, botStatus, coachActive);

  const pairs: { n: number; wIdx: number; bIdx?: number }[] = [];
  for (let i = 0; i < history.length; i += 2) {
    pairs.push({
      n: i / 2 + 1,
      wIdx: i,
      bIdx: i + 1 < history.length ? i + 1 : undefined,
    });
  }

  const handleResignClick = () => {
    if (!chess.canResign) return;
    if (!confirmingResign) {
      setConfirmingResign(true);
      return;
    }
    setConfirmingResign(false);
    chess.resign();
  };

  const handleNewMatch = () => {
    review.exitReview();
    chess.openSetup();
  };

  const reviewingReady = review.reviewOpen && review.reviewStatus === "ready";
  const reviewDisplayFen = useMemo(() => {
    if (!reviewingReady) return null;
    if (review.inVariation && review.variationFens.length > 0) {
      return review.variationFens[review.variationFens.length - 1];
    }
    return fens[review.reviewPly] ?? fens[fens.length - 1];
  }, [fens, review.inVariation, review.reviewPly, review.variationFens, reviewingReady]);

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
          mode: chess.config.mode,
          playerColor: chess.playerColor,
        }),
      );
    },
    [chess.config.mode, chess.playerColor, playSound],
  );

  const handleReviewMove = useCallback(
    (from: Square, to: Square): boolean => {
      if (!reviewDisplayFen) return false;
      const g = new Chess(reviewDisplayFen);
      const legal = g.moves({ square: from, verbose: true });
      const matching = legal.filter((m) => m.to === to);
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
    [playVariationAudio, review, reviewDisplayFen],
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

  const displayRows = reviewBoardState ? reviewBoardState.rows : chess.rows;
  const displayTurn = reviewBoardState ? reviewBoardState.turn : chess.turn;
  const displayKingInCheck = reviewBoardState
    ? reviewBoardState.kingInCheck
    : chess.kingInCheck;
  let displayLastMove = chess.lastMove;
  if (reviewingReady) {
    if (review.inVariation && review.variationMoves.length > 0) {
      displayLastMove = review.variationMoves[review.variationMoves.length - 1];
    } else {
      displayLastMove = review.reviewPly >= 1 ? history[review.reviewPly - 1] : null;
    }
  }

  const currentReviewItem =
    reviewingReady && review.reviewPly >= 1
      ? review.plies[review.reviewPly - 1]
      : undefined;

  // In live Coach Mode, show the latest evaluated ply's badge cleanly without flickering
  // off the board during the brief ~250ms window when the Coach's reply is being analyzed.
  const liveLastReviewed = useMemo(() => {
    if (review.reviewOpen || !coachActive || history.length === 0) return undefined;
    const latest = review.plies[history.length - 1];
    if (latest) return latest;
    if (history.length >= 2) {
      const prev = review.plies[history.length - 2];
      const latestMove = history[history.length - 1];
      if (prev && prev.to !== latestMove.to && prev.to !== latestMove.from) {
        return prev;
      }
    }
    return undefined;
  }, [coachActive, history, review.plies, review.reviewOpen]);

  const activeBadgeSource = reviewingReady
    ? review.inVariation
      ? undefined
      : currentReviewItem
    : liveLastReviewed;
  const badgeOverlay = activeBadgeSource
    ? {
        square: activeBadgeSource.to,
        classification: activeBadgeSource.classification,
      }
    : null;

  let bestMoveArrow = null;
  if (reviewingReady && review.showBestMoveArrow) {
    bestMoveArrow = review.inVariation
      ? review.variationEval?.bestMove ?? null
      : currentReviewItem?.bestMove ?? null;
  } else if (
    !reviewingReady &&
    coachActive &&
    review.coachShowBestArrow &&
    review.latestCoachPly?.bestMove
  ) {
    bestMoveArrow = review.latestCoachPly.bestMove;
  }

  const showEvalBar = review.reviewOpen || coachActive;
  const activeEval = reviewingReady
    ? review.inVariation
      ? review.variationEval
      : currentReviewItem?.evalAfter ?? null
    : review.liveEval;

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-3 py-4 sm:gap-6 sm:px-6 sm:py-8">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-2xl font-bold sm:text-3xl">Jogar</h1>
        <div className="flex items-center gap-2">
          {inRouter && (
            <Link
              to="/profile"
              className="inline-flex min-h-11 items-center rounded-sm border-2 border-line bg-paper px-3 py-1.5 text-sm font-semibold hover:bg-surface-strong active:translate-y-px"
            >
              Histórico
            </Link>
          )}
          <button
            type="button"
            role="switch"
            aria-checked={soundEnabled}
            onClick={toggleSound}
            className={`inline-flex min-h-11 items-center gap-2 rounded-sm border-2 border-line px-3 py-1.5 text-sm font-semibold active:translate-y-px ${
              soundEnabled
                ? "bg-surface text-ink hover:bg-surface-strong"
                : "bg-paper text-ink hover:bg-surface-strong"
            }`}
          >
            {soundEnabled ? (
              <SoundOnIcon className="size-5 shrink-0" />
            ) : (
              <SoundOffIcon className="size-5 shrink-0" />
            )}
            <span className="sr-only">
              Efeitos sonoros, {soundEnabled ? "Som: ligado" : "Som: mudo"}
            </span>
          </button>
        </div>
      </header>

      <div className="grid items-start gap-4 sm:gap-6 lg:grid-cols-[minmax(0,42rem)_minmax(20rem,1fr)]">
        <div
          className={`mx-auto w-full max-w-[min(40rem,calc(100dvh-12rem))] min-w-0 lg:max-w-none ${
            showEvalBar
              ? "grid gap-2 lg:grid-cols-[2rem_minmax(0,1fr)] lg:items-stretch lg:gap-3"
              : ""
          }`}
        >
          {showEvalBar && (
            <>
              <div className="lg:hidden">
                <EvaluationBar
                  evaluation={activeEval}
                  flipped={effectiveFlipped}
                  orientation="horizontal"
                />
              </div>
              <div className="hidden lg:flex">
                <EvaluationBar
                  evaluation={activeEval}
                  flipped={effectiveFlipped}
                  orientation="vertical"
                />
              </div>
            </>
          )}

          <div className="grid min-w-0 gap-1">
            <div className="flex items-center justify-between gap-2">
              <MaterialBar rows={displayRows} color={effectiveFlipped ? "w" : "b"} />
              {chess.clockState.enabled && !review.reviewOpen && (
                <ChessClock
                  color={effectiveFlipped ? "w" : "b"}
                  remainingMs={
                    effectiveFlipped ? chess.clockState.whiteMs : chess.clockState.blackMs
                  }
                  active={
                    chess.clockState.activeColor === (effectiveFlipped ? "w" : "b")
                  }
                />
              )}
            </div>
            <Board
              rows={displayRows}
              turn={displayTurn}
              flipped={effectiveFlipped}
              interactive={review.reviewOpen ? reviewingReady : chess.canPlayerMove}
              lastMove={displayLastMove}
              kingInCheck={displayKingInCheck}
              pending={review.reviewOpen ? (reviewingReady ? reviewPending : null) : chess.pending}
              legalTargets={reviewingReady ? reviewLegalTargets : chess.legalTargets}
              onMove={reviewingReady ? handleReviewMove : chess.tryMove}
              onPromote={reviewingReady ? handleReviewPromote : chess.confirmPromotion}
              onCancelPromotion={
                reviewingReady ? () => setReviewPending(null) : chess.cancelPromotion
              }
              onIllegalMove={() => playSound("illegal")}
              badgeOverlay={badgeOverlay}
              bestMoveArrow={bestMoveArrow}
              premoveColor={
                review.reviewOpen || chess.setupOpen || over
                  ? null
                  : chess.config.mode === "bot" || chess.config.mode === "online"
                    ? !chess.canPlayerMove
                      ? chess.playerColor
                      : null
                    : chess.turn === "w"
                      ? "b"
                      : "w"
              }
            />
            <div className="flex items-center justify-between gap-2">
              <MaterialBar rows={displayRows} color={effectiveFlipped ? "b" : "w"} />
              {chess.clockState.enabled && !review.reviewOpen && (
                <ChessClock
                  color={effectiveFlipped ? "b" : "w"}
                  remainingMs={
                    effectiveFlipped ? chess.clockState.blackMs : chess.clockState.whiteMs
                  }
                  active={
                    chess.clockState.activeColor === (effectiveFlipped ? "b" : "w")
                  }
                />
              )}
            </div>
          </div>
        </div>

        <aside className="grid min-w-0 gap-4">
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
              onFlipBoard={() => chess.setFlipped((f) => !f)}
              onRetryReview={review.startReview}
              onCancelReview={review.cancelReview}
              onExitReview={review.exitReview}
              onNewMatch={handleNewMatch}
              onExportPgn={history.length > 0 ? handleExportPgn : undefined}
              inVariation={review.inVariation}
              variationMoves={review.variationMoves}
              variationEval={review.variationEval}
              variationAnalyzing={review.variationAnalyzing}
              onStepVariationBack={review.stepVariationBack}
              onExitVariation={review.exitVariation}
            />
          ) : (
            <>
              <div className="grid gap-3">
                <MatchSetupPanel
                  open={chess.setupOpen}
                  config={chess.config}
                  playerColor={chess.playerColor}
                  roomState={chess.roomState}
                  initialRoomCode={initialRoomCode}
                  onChange={chess.setConfig}
                  onStart={() => chess.startMatch()}
                  onCreateRoom={() => chess.createPrivateRoom()}
                  onJoinRoom={(codeOrLink) => chess.joinPrivateRoom(codeOrLink)}
                  onLeaveRoom={() => chess.leavePrivateRoom()}
                />

                {chess.config.mode === "online" &&
                  !chess.setupOpen &&
                  (chess.roomState.status === "disconnected" ||
                    chess.roomState.status === "error") && (
                    <div
                      role="alert"
                      className="rounded-sm border-2 border-line bg-surface p-3 text-sm font-semibold"
                    >
                      {chess.roomState.error ?? "Conexão com a sala encerrada."}
                    </div>
                  )}

                {chess.config.mode === "online" &&
                  chess.roomState.drawOfferFrom !== null &&
                  status.kind === "playing" && (
                    <div
                      role="status"
                      className="grid gap-2 rounded-sm border-2 border-line bg-surface p-3"
                    >
                      <p className="text-sm font-semibold">
                        O oponente ofereceu empate.
                      </p>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => chess.respondDraw(true)}
                          className="min-h-11 rounded-sm border-2 border-line bg-accent px-3 text-sm font-semibold text-accent-ink hover:opacity-95 active:translate-y-px"
                        >
                          Aceitar
                        </button>
                        <button
                          type="button"
                          onClick={() => chess.respondDraw(false)}
                          className={buttonClass}
                        >
                          Recusar
                        </button>
                      </div>
                    </div>
                  )}

                <p
                  role="status"
                  aria-live="polite"
                  className={`rounded-sm border-2 border-line px-3 py-2 font-display text-lg font-bold ${
                    over ? "bg-accent text-accent-ink" : "bg-surface"
                  }`}
                >
                  {statusText}
                </p>

                {over && history.length > 0 && (
                  <button
                    type="button"
                    onClick={review.startReview}
                    className="min-h-11 w-full rounded-sm border-2 border-line bg-accent px-4 py-2 font-display text-base font-bold text-accent-ink hover:opacity-95 active:translate-y-px"
                  >
                    Revisar partida
                  </button>
                )}

                {coachActive && status.kind !== "resigned" && (
                  <CoachCard
                    latestPly={review.latestCoachPly}
                    latestBotPly={review.latestBotPly}
                    isAnalyzing={review.isAnalyzingLive}
                    canRetry={chess.canUndo}
                    showBestArrow={review.coachShowBestArrow}
                    onToggleBestArrow={() =>
                      review.setCoachShowBestArrow((v) => !v)
                    }
                    onRetryMove={chess.undo}
                  />
                )}

                {botStatus === "error" && (
                  <div
                    role="alert"
                    className="grid gap-2 rounded-sm border-2 border-line bg-surface p-3"
                  >
                    <p className="text-sm font-semibold">
                      {botError ??
                        "Não foi possível calcular o lance do Stockfish."}
                    </p>
                    <button
                      type="button"
                      onClick={chess.retryBotMove}
                      className="min-h-11 rounded-sm border-2 border-line bg-accent px-3 text-sm font-semibold text-accent-ink hover:opacity-95 active:translate-y-px"
                    >
                      Tentar novamente
                    </button>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    className={buttonClass}
                    onClick={chess.undo}
                    disabled={!chess.canUndo}
                  >
                    Desfazer
                  </button>
                  <button
                    type="button"
                    className={buttonClass}
                    onClick={() => chess.setFlipped((f) => !f)}
                  >
                    Virar tabuleiro
                  </button>
                  <button
                    type="button"
                    onClick={handleResignClick}
                    disabled={!chess.canResign}
                    className={
                      confirmingResign
                        ? "min-h-11 rounded-sm border-2 border-line bg-accent px-3 py-1.5 font-semibold text-accent-ink underline decoration-2 underline-offset-4 active:translate-y-px"
                        : buttonClass
                    }
                  >
                    {confirmingResign ? "Confirmar desistência?" : "Desistir"}
                  </button>
                  <button
                    type="button"
                    className={buttonClass}
                    onClick={handleNewMatch}
                  >
                    Nova partida
                  </button>
                  {chess.config.mode === "online" &&
                    chess.roomState.status === "connected" &&
                    status.kind === "playing" && (
                      <button
                        type="button"
                        className={`${buttonClass} col-span-2`}
                        onClick={chess.offerDraw}
                        disabled={chess.roomState.drawOfferSent}
                      >
                        {chess.roomState.drawOfferSent
                          ? "Empate oferecido..."
                          : "Oferecer empate"}
                      </button>
                    )}
                  {chess.config.mode === "online" &&
                    chess.roomState.status === "connected" &&
                    over && (
                      <button
                        type="button"
                        onClick={chess.requestRematch}
                        disabled={chess.roomState.rematchSent}
                        className="col-span-2 min-h-11 rounded-sm border-2 border-line bg-accent px-3 py-1.5 font-semibold text-accent-ink hover:opacity-95 active:translate-y-px disabled:opacity-60"
                      >
                        {chess.roomState.rematchRequested
                          ? "Aceitar revanche"
                          : chess.roomState.rematchSent
                            ? "Revanche solicitada..."
                            : "Pedir revanche"}
                      </button>
                    )}
                </div>
              </div>

              <section aria-labelledby="moves-title">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 id="moves-title" className="font-display text-lg font-bold">
                    Lances
                  </h2>
                  {history.length > 0 && (
                    <button
                      type="button"
                      onClick={handleExportPgn}
                      className="min-h-11 rounded-sm border-2 border-line bg-paper px-3 py-1 text-xs font-semibold hover:bg-surface active:translate-y-px active:bg-surface-strong"
                    >
                      {pgnNotice ? "PGN exportado!" : "Exportar PGN"}
                    </button>
                  )}
                </div>
                {pairs.length === 0 ? (
                  <p className="mt-2 text-ink-soft">
                    Nenhum lance ainda. As brancas começam.
                  </p>
                ) : (
                  <ol className="mt-2 grid max-h-56 grid-cols-[auto_1fr_1fr] gap-x-4 gap-y-1 overflow-y-auto font-mono text-sm lg:max-h-80">
                    {pairs.map((p) => {
                      const wRev = coachActive ? review.plies[p.wIdx] : undefined;
                      const bRev =
                        coachActive && p.bIdx !== undefined
                          ? review.plies[p.bIdx]
                          : undefined;
                      return (
                        <li key={p.n} className="col-span-3 grid grid-cols-subgrid items-center">
                          <span className="text-ink-soft">{p.n}.</span>
                          <span className="inline-flex items-center gap-1.5">
                            {wRev && (
                              <ClassificationBadge
                                classification={wRev.classification}
                                size="sm"
                              />
                            )}
                            <span>{history[p.wIdx].san}</span>
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            {bRev && (
                              <ClassificationBadge
                                classification={bRev.classification}
                                size="sm"
                              />
                            )}
                            <span>
                              {p.bIdx !== undefined ? history[p.bIdx].san : ""}
                            </span>
                          </span>
                        </li>
                      );
                    })}
                  </ol>
                )}
              </section>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
