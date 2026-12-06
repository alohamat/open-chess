import type { Color } from "chess.js";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useInRouterContext } from "react-router-dom";
import { useSound } from "../audio/soundContext";
import { useAutoFlip2P } from "../chess/boardSettings";
import { useBoardClock, useBoardContext, type BoardContextValue } from "../chess/boardContext";
import { BoardProvider } from "../chess/BoardProvider";
import { buildMatchPgn } from "../chess/pgn";
import { COLOR_NAME } from "../chess/pieces";
import { useReviewBoardController } from "../chess/review/useReviewBoardController";
import type { BotStatus, GameStatus, UseChessGameOptions } from "../chess/types";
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

export default function BoardPage({ gameOptions }: BoardPageProps) {
  const boardCtx = useBoardContext();
  if (boardCtx && !gameOptions) {
    return <BoardPageContent boardCtx={boardCtx} />;
  }
  return (
    <BoardProvider gameOptions={gameOptions}>
      <BoardPageWithContext />
    </BoardProvider>
  );
}

function BoardClock({ color }: { color: Color }) {
  const clockState = useBoardClock();
  if (!clockState.enabled) return null;
  return (
    <ChessClock
      color={color}
      remainingMs={color === "w" ? clockState.whiteMs : clockState.blackMs}
      active={clockState.activeColor === color}
    />
  );
}

function BoardPageWithContext() {
  const boardCtx = useBoardContext();
  if (!boardCtx) {
    throw new Error("BoardPageWithContext must be used within a BoardProvider");
  }
  return <BoardPageContent boardCtx={boardCtx} />;
}

function BoardPageContent({ boardCtx }: { boardCtx: BoardContextValue }) {
  const inRouter = useInRouterContext();
  const { soundEnabled, toggleSound, playSound } = useSound();
  const { chess, review, coachActive, initialRoomCode } = boardCtx;
  const { status, history, fens, botStatus, botError } = chess;

  const [autoFlip2P] = useAutoFlip2P();
  const effectiveFlipped =
    chess.config.mode === "local" && autoFlip2P && !review.reviewOpen && !chess.setupOpen
      ? chess.turn === "b"
      : chess.flipped;

  const [confirmingResign, setConfirmingResign] = useState(false);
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

  const reviewCtrl = useReviewBoardController({
    review,
    history,
    fens,
    mode: chess.config.mode,
    playerColor: chess.playerColor,
    playSound,
    escapeToExit: true,
  });

  const handleExportPgn = useCallback(() => {
    if (history.length === 0) return;
    const pgn = buildMatchPgn({
      history,
      initialFen: fens[0],
      status,
      config: chess.config,
      playerColor: chess.playerColor,
    });
    reviewCtrl.exportPgn(pgn);
  }, [chess.config, chess.playerColor, fens, history, reviewCtrl, status]);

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

  const { reviewingReady, reviewBoardState } = reviewCtrl;
  const displayRows = reviewBoardState ? reviewBoardState.rows : chess.rows;
  const displayTurn = reviewBoardState ? reviewBoardState.turn : chess.turn;
  const displayKingInCheck = reviewBoardState
    ? reviewBoardState.kingInCheck
    : chess.kingInCheck;
  const displayLastMove = reviewingReady ? reviewCtrl.reviewLastMove : chess.lastMove;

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

  const badgeOverlay = reviewingReady
    ? reviewCtrl.reviewBadgeOverlay
    : liveLastReviewed
      ? { square: liveLastReviewed.to, classification: liveLastReviewed.classification }
      : null;

  const bestMoveArrow = reviewingReady
    ? reviewCtrl.reviewBestMoveArrow
    : coachActive && review.coachShowBestArrow && review.latestCoachPly?.bestMove
      ? review.latestCoachPly.bestMove
      : null;

  const showEvalBar = review.reviewOpen || coachActive;
  const activeEval = reviewingReady ? reviewCtrl.reviewActiveEval : review.liveEval;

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
              {!review.reviewOpen && <BoardClock color={effectiveFlipped ? "w" : "b"} />}
            </div>
            <Board
              rows={displayRows}
              turn={displayTurn}
              flipped={effectiveFlipped}
              interactive={review.reviewOpen ? reviewingReady : chess.canPlayerMove}
              lastMove={displayLastMove}
              kingInCheck={displayKingInCheck}
              pending={
                review.reviewOpen ? (reviewingReady ? reviewCtrl.reviewPending : null) : chess.pending
              }
              legalTargets={reviewingReady ? reviewCtrl.reviewLegalTargets : chess.legalTargets}
              onMove={reviewingReady ? reviewCtrl.handleReviewMove : chess.tryMove}
              onPromote={reviewingReady ? reviewCtrl.handleReviewPromote : chess.confirmPromotion}
              onCancelPromotion={
                reviewingReady ? reviewCtrl.clearReviewPending : chess.cancelPromotion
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
              {!review.reviewOpen && <BoardClock color={effectiveFlipped ? "b" : "w"} />}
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
              onSelectPly={(ply) => reviewCtrl.stepReviewTo(ply, ply > review.reviewPly)}
              onStepTo={reviewCtrl.stepReviewTo}
              onNextError={reviewCtrl.handleNextError}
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
                      className="grid gap-2 rounded-sm border-2 border-line bg-surface p-3 text-sm font-semibold"
                    >
                      <p>{chess.roomState.error ?? "Conexão com a sala encerrada."}</p>
                      {chess.roomState.code && status.kind === "playing" && (
                        <button
                          type="button"
                          onClick={chess.reconnectPrivateRoom}
                          className="min-h-11 rounded-sm border-2 border-line bg-accent px-3 text-sm font-semibold text-accent-ink hover:opacity-95 active:translate-y-px"
                        >
                          Reconectar
                        </button>
                      )}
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
                      {reviewCtrl.pgnNotice ? "PGN exportado!" : "Exportar PGN"}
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
