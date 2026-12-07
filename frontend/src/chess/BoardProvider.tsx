import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useSound } from "../audio/soundContext";
import { useAuth } from "./api/authContext";
import { BoardClockContext, BoardContext, type BoardContextValue } from "./boardContext";
import { useCoachSettings } from "./coachSettingsContext";
import type { SavedMatch } from "./matchHistory";
import { extractRoomCode } from "./multiplayer/types";
import { buildMatchPgn } from "./pgn";
import { useGameReview } from "./review/useGameReview";
import type { GameStatus, MatchConfig, UseChessGameOptions } from "./types";
import { useChessGame } from "./useChessGame";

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

function hasAccuracyValue(white: number | null, black: number | null): boolean {
  return white !== null || black !== null;
}

export interface BoardProviderProps {
  children: ReactNode;
  gameOptions?: UseChessGameOptions;
}

export function BoardProvider({ children, gameOptions }: BoardProviderProps) {
  const initialRoomCode = useMemo(() => {
    if (typeof window === "undefined") return "";
    const param = new URLSearchParams(window.location.search).get("room");
    return param ? (extractRoomCode(param) ?? "") : "";
  }, []);

  const { playSound } = useSound();
  const { coachMoveDelayMs } = useCoachSettings();
  const { user, recordMatch, recordMatchAccuracy } = useAuth();
  const chess = useChessGame({
    ...gameOptions,
    persistMatch: gameOptions?.persistMatch ?? !gameOptions,
    coachMoveDelayMs: gameOptions?.coachMoveDelayMs ?? coachMoveDelayMs,
    onSound: (cue) => {
      playSound(cue);
      gameOptions?.onSound?.(cue);
    },
  });
  const { status, history, fens } = chess;

  const joinedFromUrlRef = useRef(false);
  useEffect(() => {
    if (!initialRoomCode || joinedFromUrlRef.current) return;
    joinedFromUrlRef.current = true;
    chess.joinPrivateRoom(initialRoomCode);
  }, [chess, initialRoomCode]);

  const initiallyEndedMatchId =
    status.kind !== "playing" && history.length > 0 ? chess.matchId : null;
  const [restoredEndedMatchId, setRestoredEndedMatchId] = useState<string | null>(
    initiallyEndedMatchId,
  );
  if (
    restoredEndedMatchId !== null &&
    (status.kind === "playing" || restoredEndedMatchId !== chess.matchId)
  ) {
    setRestoredEndedMatchId(null);
  }
  const isRestoredEndedMatch = restoredEndedMatchId === chess.matchId;

  const coachActive =
    chess.config.mode === "bot" &&
    chess.config.coachMode &&
    !chess.setupOpen &&
    !isRestoredEndedMatch;

  const review = useGameReview({
    history,
    fens,
    coachMode: coachActive,
    playerColor: chess.playerColor,
    engineFactory: gameOptions?.analysisEngineFactory,
    movetimeMs: gameOptions?.analysisMovetimeMs,
  });

  const allPliesEvaluated =
    history.length > 0 &&
    review.plies.length === history.length &&
    review.plies.every(Boolean);

  const savedMatchIdRef = useRef<string | null>(initiallyEndedMatchId);
  const recordedAccuracyKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (status.kind === "playing") {
      if (savedMatchIdRef.current === chess.matchId) {
        savedMatchIdRef.current = null;
        recordedAccuracyKeyRef.current = null;
      }
      return;
    }
    if (history.length === 0) return;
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

    const initialAccuracy =
      allPliesEvaluated &&
      hasAccuracyValue(review.summary.whiteAccuracy, review.summary.blackAccuracy)
        ? {
            white: review.summary.whiteAccuracy,
            black: review.summary.blackAccuracy,
          }
        : null;

    if (initialAccuracy) {
      recordedAccuracyKeyRef.current = `${chess.matchId}:${initialAccuracy.white}:${initialAccuracy.black}`;
    }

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
      accuracy: initialAccuracy,
      pgn,
    });
  }, [
    allPliesEvaluated,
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

  useEffect(() => {
    if (
      status.kind === "playing" ||
      history.length === 0 ||
      savedMatchIdRef.current !== chess.matchId ||
      (isRestoredEndedMatch && review.reviewStatus !== "ready") ||
      !allPliesEvaluated ||
      review.reviewStatus === "analyzing" ||
      review.reviewStatus === "error" ||
      review.isAnalyzingLive ||
      !hasAccuracyValue(review.summary.whiteAccuracy, review.summary.blackAccuracy)
    ) {
      return;
    }
    const key = `${chess.matchId}:${review.summary.whiteAccuracy}:${review.summary.blackAccuracy}`;
    if (recordedAccuracyKeyRef.current === key) return;
    recordedAccuracyKeyRef.current = key;
    recordMatchAccuracy(chess.matchId, {
      white: review.summary.whiteAccuracy,
      black: review.summary.blackAccuracy,
    });
  }, [
    allPliesEvaluated,
    chess.matchId,
    history.length,
    isRestoredEndedMatch,
    recordMatchAccuracy,
    review.isAnalyzingLive,
    review.reviewStatus,
    review.summary,
    status.kind,
  ]);

  const value = useMemo<BoardContextValue>(
    () => ({
      chess,
      review,
      coachActive,
      initialRoomCode,
    }),
    [chess, review, coachActive, initialRoomCode],
  );

  return (
    <BoardContext.Provider value={value}>
      <BoardClockContext.Provider value={chess.clockStore}>
        {children}
      </BoardClockContext.Provider>
    </BoardContext.Provider>
  );
}
