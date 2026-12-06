import { Chess, type Color, type Move, type Square } from "chess.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { resolveMoveSound } from "../audio/soundEvents";
import type { ClockState, ClockStore } from "./clockStore";
import {
  CURRENT_MATCH_STORAGE_KEY,
  loadPersistedMatch,
  savePersistedMatch,
  type RestoredMatch,
} from "./matchPersistence";
import type { TimeControl } from "./timeControl";
import {
  DEFAULT_CONFIG,
  type BoardCell,
  type BotStatus,
  type GameStatus,
  type MatchConfig,
  type MatchMode,
  type PendingPromotion,
  type PromotionPiece,
  type RoomState,
  type SideChoice,
  type UseChessGameOptions,
} from "./types";
import { useBotPlayer } from "./useBotPlayer";
import { useChessClock } from "./useChessClock";
import { usePrivateRoom } from "./usePrivateRoom";

export { CURRENT_MATCH_STORAGE_KEY };
export type {
  BoardCell,
  BotStatus,
  ClockState,
  ClockStore,
  GameStatus,
  MatchConfig,
  MatchMode,
  PendingPromotion,
  PromotionPiece,
  RoomState,
  SideChoice,
  UseChessGameOptions,
};

function describeDraw(game: Chess): string {
  if (game.isStalemate()) return "Afogamento";
  if (game.isThreefoldRepetition()) return "Repetição tripla";
  if (game.isInsufficientMaterial()) return "Material insuficiente";
  return "Regra dos 50 lances";
}

function defaultRandomColor(): Color {
  return Math.random() < 0.5 ? "w" : "b";
}

function createMatchId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `match-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function useChessGame(options?: UseChessGameOptions) {
  const [restored] = useState<RestoredMatch | null>(() =>
    options?.persistMatch ? loadPersistedMatch() : null,
  );
  const [game] = useState(() => restored?.game ?? new Chess());
  const [version, setVersion] = useState(0);
  const [matchId, setMatchId] = useState<string>(() => restored?.matchId ?? createMatchId());
  const [pending, setPending] = useState<PendingPromotion | null>(null);
  const [config, setConfigState] = useState<MatchConfig>(() => restored?.config ?? DEFAULT_CONFIG);
  const [setupOpen, setSetupOpen] = useState(() => restored?.setupOpen ?? true);
  const [matchStarted, setMatchStarted] = useState(() => restored?.matchStarted ?? false);
  const [playerColor, setPlayerColor] = useState<Color>(() => restored?.playerColor ?? "w");
  const [flipped, setFlipped] = useState(() => restored?.flipped ?? false);
  const [resignedWinner, setResignedWinner] = useState<Color | null>(
    () => restored?.resignedWinner ?? null,
  );
  const [timeoutWinner, setTimeoutWinner] = useState<Color | null>(
    () => restored?.timeoutWinner ?? null,
  );
  const [agreedDraw, setAgreedDraw] = useState(() => restored?.agreedDraw ?? false);

  const optionsRef = useRef(options);
  useEffect(() => {
    optionsRef.current = options;
  });

  const stateRef = useRef({
    config: restored?.config ?? DEFAULT_CONFIG,
    setupOpen: restored?.setupOpen ?? true,
    matchStarted: restored?.matchStarted ?? false,
    playerColor: restored?.playerColor ?? ("w" as Color),
    resignedWinner: restored?.resignedWinner ?? (null as Color | null),
    timeoutWinner: restored?.timeoutWinner ?? (null as Color | null),
    agreedDraw: restored?.agreedDraw ?? false,
  });

  const sync = useCallback(() => setVersion((v) => v + 1), []);

  const emitMoveSound = useCallback(
    (applied: Move) => {
      const s = stateRef.current;
      optionsRef.current?.onSound?.(
        resolveMoveSound({
          move: applied,
          inCheck: game.inCheck(),
          gameOver: game.isGameOver(),
          mode: s.config.mode,
          playerColor: s.playerColor,
        }),
      );
    },
    [game],
  );

  const isMatchEnded = useCallback(() => {
    const s = stateRef.current;
    return (
      s.resignedWinner !== null ||
      s.timeoutWinner !== null ||
      s.agreedDraw ||
      game.isGameOver()
    );
  }, [game]);

  const onLocalTimeoutRef = useRef<(winner: Color) => void>(() => {});

  const canClockTick =
    matchStarted &&
    resignedWinner === null &&
    timeoutWinner === null &&
    !agreedDraw &&
    !game.isGameOver();

  const {
    clockStore,
    clockControl,
    initClock,
    stopClock,
    syncActiveColor,
    applyClockMove,
    setRemoteClock,
    reconcileRemoteMoveClock,
    validateAndApplyRemoteTimeout,
    getClockTimes,
    getPersistedClock,
  } = useChessClock({
    initialClock: restored?.clock,
    canTick: canClockTick,
    clockTickMs: options?.clockTickMs,
    onTimeout: (winner) => onLocalTimeoutRef.current(winner),
  });

  const {
    botStatus,
    botError,
    botStatusRef,
    runBotTurn,
    cancelBotTurn,
    notifyNewGame,
  } = useBotPlayer({
    game,
    engineFactory: options?.engineFactory,
    minBotMoveMs: options?.minBotMoveMs,
    coachMoveDelayMs: options?.coachMoveDelayMs,
    canRunTurn: () => !isMatchEnded(),
    onMoveApplied: (applied) => {
      applyClockMove(applied.color, game.isGameOver());
      emitMoveSound(applied);
      sync();
    },
  });

  const setConfig = useCallback((patch: Partial<MatchConfig>) => {
    const next: MatchConfig = { ...stateRef.current.config, ...patch };
    stateRef.current.config = next;
    setConfigState(next);
  }, []);

  const replaceConfig = useCallback((next: MatchConfig) => {
    stateRef.current.config = next;
    setConfigState(next);
  }, []);

  const resetRoomFlagsRef = useRef<() => void>(() => {});

  const beginOnlineMatch = useCallback(
    (resolvedPlayerColor: Color, tc: TimeControl, initialFen?: string) => {
      cancelBotTurn();
      if (initialFen) {
        game.load(initialFen);
      } else {
        game.reset();
      }
      setMatchId(createMatchId());
      setPending(null);

      stateRef.current.playerColor = resolvedPlayerColor;
      stateRef.current.setupOpen = false;
      stateRef.current.matchStarted = true;
      stateRef.current.resignedWinner = null;
      stateRef.current.timeoutWinner = null;
      stateRef.current.agreedDraw = false;

      setPlayerColor(resolvedPlayerColor);
      setSetupOpen(false);
      setMatchStarted(true);
      setResignedWinner(null);
      setTimeoutWinner(null);
      setAgreedDraw(false);
      setFlipped(resolvedPlayerColor === "b");
      resetRoomFlagsRef.current();
      initClock(tc, game.turn());
      optionsRef.current?.onSound?.("game-start");
      sync();
    },
    [cancelBotTurn, game, initClock, sync],
  );

  const resetToSetupBoard = useCallback(() => {
    game.reset();
    setPending(null);
    stateRef.current.setupOpen = true;
    stateRef.current.matchStarted = false;
    stateRef.current.resignedWinner = null;
    stateRef.current.timeoutWinner = null;
    stateRef.current.agreedDraw = false;
    setSetupOpen(true);
    setMatchStarted(false);
    setResignedWinner(null);
    setTimeoutWinner(null);
    setAgreedDraw(false);
    setFlipped(false);
    sync();
  }, [game, sync]);

  const {
    roomState,
    roomMetaRef,
    closeRoomTransport,
    createPrivateRoom,
    joinPrivateRoom,
    reconnectPrivateRoom,
    leavePrivateRoom,
    sendMove,
    sendResign,
    sendTimeout,
    offerDraw,
    respondDraw,
    requestRematch,
    resetRoundRoomFlags,
  } = usePrivateRoom({
    game,
    clock: {
      stopClock,
      syncActiveColor,
      setRemoteClock,
      reconcileRemoteMoveClock,
      validateAndApplyRemoteTimeout,
      getClockTimes,
    },
    roomTransportFactory: options?.roomTransportFactory,
    randomColor: options?.randomColor,
    getMatchContext: () => ({
      config: stateRef.current.config,
      matchStarted: stateRef.current.matchStarted,
      playerColor: stateRef.current.playerColor,
      isMatchOver: isMatchEnded(),
    }),
    onConfigChange: replaceConfig,
    onBeforeAttach: cancelBotTurn,
    onBeginOnlineMatch: beginOnlineMatch,
    onRemoteMoveApplied: (applied) => {
      setPending(null);
      emitMoveSound(applied);
      sync();
    },
    onRemoteStateSynced: () => {
      setPending(null);
      sync();
    },
    onRemoteResign: (winner) => {
      setPending(null);
      stateRef.current.resignedWinner = winner;
      setResignedWinner(winner);
      optionsRef.current?.onSound?.("game-end");
      sync();
    },
    onRemoteTimeout: (winner) => {
      setPending(null);
      stateRef.current.timeoutWinner = winner;
      setTimeoutWinner(winner);
      optionsRef.current?.onSound?.("game-end");
      sync();
    },
    onAgreedDraw: () => {
      setPending(null);
      stateRef.current.agreedDraw = true;
      setAgreedDraw(true);
      optionsRef.current?.onSound?.("game-end");
      sync();
    },
    onLeaveReset: resetToSetupBoard,
  });

  useEffect(() => {
    resetRoomFlagsRef.current = resetRoundRoomFlags;
    onLocalTimeoutRef.current = (winner: Color) => {
      cancelBotTurn();
      setPending(null);
      stateRef.current.timeoutWinner = winner;
      setTimeoutWinner(winner);
      if (stateRef.current.config.mode === "online") {
        sendTimeout(winner);
      }
      optionsRef.current?.onSound?.("game-end");
      sync();
    };
  });

  const startMatch = useCallback(
    (override?: Partial<MatchConfig>) => {
      cancelBotTurn();
      const nextConfig: MatchConfig = override
        ? { ...stateRef.current.config, ...override }
        : stateRef.current.config;
      stateRef.current.config = nextConfig;
      setConfigState(nextConfig);

      if (nextConfig.mode === "online") {
        createPrivateRoom(nextConfig);
        return;
      }

      closeRoomTransport();

      const pickRandom = optionsRef.current?.randomColor ?? defaultRandomColor;
      const resolvedColor: Color =
        nextConfig.mode === "local"
          ? "w"
          : nextConfig.sideChoice === "random"
            ? pickRandom()
            : nextConfig.sideChoice;

      game.reset();
      notifyNewGame();
      setMatchId(createMatchId());
      setPending(null);

      stateRef.current.playerColor = resolvedColor;
      stateRef.current.setupOpen = false;
      stateRef.current.matchStarted = true;
      stateRef.current.resignedWinner = null;
      stateRef.current.timeoutWinner = null;
      stateRef.current.agreedDraw = false;

      setPlayerColor(resolvedColor);
      setSetupOpen(false);
      setMatchStarted(true);
      setResignedWinner(null);
      setTimeoutWinner(null);
      setAgreedDraw(false);
      setFlipped(nextConfig.mode === "bot" ? resolvedColor === "b" : false);
      initClock(nextConfig.timeControl, game.turn());
      optionsRef.current?.onSound?.("game-start");
      sync();

      if (nextConfig.mode === "bot" && game.turn() !== resolvedColor) {
        runBotTurn(nextConfig.difficulty, nextConfig.coachMode);
      }
    },
    [
      cancelBotTurn,
      closeRoomTransport,
      createPrivateRoom,
      game,
      initClock,
      notifyNewGame,
      runBotTurn,
      sync,
    ],
  );

  const openSetup = useCallback(() => {
    cancelBotTurn();
    closeRoomTransport();
    stopClock();
    notifyNewGame();
    setMatchId(createMatchId());
    resetToSetupBoard();
  }, [cancelBotTurn, closeRoomTransport, notifyNewGame, resetToSetupBoard, stopClock]);

  const canMoveNow = useCallback((): boolean => {
    const s = stateRef.current;
    if (isMatchEnded()) return false;
    if (s.config.mode === "online") {
      return (
        roomMetaRef.current.roomStatus === "connected" &&
        s.matchStarted &&
        game.turn() === s.playerColor
      );
    }
    if (s.config.mode === "local") return true;
    if (botStatusRef.current !== "idle") return false;
    if (!s.matchStarted && s.setupOpen) {
      return s.config.sideChoice === "w" && game.turn() === "w";
    }
    return game.turn() === s.playerColor;
  }, [botStatusRef, game, isMatchEnded, roomMetaRef]);

  const snapshot = useMemo(() => {
    void version;
    const g = game;
    const rows: BoardCell[][] = g.board().map((rank, r) =>
      rank.map((cell, f) => ({
        square: `${"abcdefgh"[f]}${8 - r}` as Square,
        piece: cell ? { type: cell.type, color: cell.color } : null,
      })),
    );
    const history = g.history({ verbose: true });
    const fens =
      history.length === 0 ? [g.fen()] : [history[0].before, ...history.map((m) => m.after)];
    const status: GameStatus =
      resignedWinner !== null
        ? { kind: "resigned", winner: resignedWinner }
        : timeoutWinner !== null
          ? { kind: "timeout", winner: timeoutWinner }
          : agreedDraw
            ? { kind: "draw", reason: "Empate por acordo" }
            : g.isCheckmate()
              ? { kind: "checkmate", winner: g.turn() === "w" ? "b" : "w" }
              : g.isDraw()
                ? { kind: "draw", reason: describeDraw(g) }
                : { kind: "playing", turn: g.turn(), check: g.inCheck() };
    let kingInCheck: Square | null = null;
    if (g.inCheck()) {
      for (const row of rows) {
        for (const c of row) {
          if (c.piece?.type === "k" && c.piece.color === g.turn()) kingInCheck = c.square;
        }
      }
    }
    return {
      rows,
      history,
      fens,
      status,
      turn: g.turn(),
      kingInCheck,
      lastMove: history.length > 0 ? history[history.length - 1] : null,
    };
  }, [agreedDraw, game, resignedWinner, timeoutWinner, version]);

  const legalTargets = useCallback(
    (from: Square): Move[] => {
      if (!canMoveNow()) return [];
      return game.moves({ square: from, verbose: true });
    },
    [canMoveNow, game],
  );

  const ensureImplicitStartOnMove = useCallback(() => {
    const s = stateRef.current;
    if (!s.matchStarted) {
      s.matchStarted = true;
      s.setupOpen = false;
      s.playerColor = "w";
      setMatchId(createMatchId());
      setMatchStarted(true);
      setSetupOpen(false);
      setPlayerColor("w");
      setFlipped(false);
      initClock(s.config.timeControl, "w");
    }
  }, [initClock]);

  const finalizeLocalMove = useCallback(
    (applied: Move) => {
      const s = stateRef.current;
      const over = game.isGameOver();
      applyClockMove(applied.color, over);
      emitMoveSound(applied);
      sync();
      if (s.config.mode === "online") {
        sendMove(applied);
      } else if (s.config.mode === "bot" && !over && game.turn() !== s.playerColor) {
        runBotTurn(s.config.difficulty, s.config.coachMode);
      }
    },
    [applyClockMove, emitMoveSound, game, runBotTurn, sendMove, sync],
  );

  /** Returns true when the move was applied or is waiting for a promotion choice. */
  const tryMove = useCallback(
    (from: Square, to: Square): boolean => {
      if (!canMoveNow()) return false;
      const candidates = game
        .moves({ square: from, verbose: true })
        .filter((m) => m.to === to);
      if (candidates.length === 0) return false;
      ensureImplicitStartOnMove();
      if (candidates.some((m) => m.promotion)) {
        setPending({ from, to });
        return true;
      }
      const applied = game.move({ from, to });
      finalizeLocalMove(applied);
      return true;
    },
    [canMoveNow, ensureImplicitStartOnMove, finalizeLocalMove, game],
  );

  const confirmPromotion = useCallback(
    (piece: PromotionPiece) => {
      if (!pending || !canMoveNow()) return;
      const applied = game.move({ from: pending.from, to: pending.to, promotion: piece });
      setPending(null);
      finalizeLocalMove(applied);
    },
    [canMoveNow, finalizeLocalMove, game, pending],
  );

  const cancelPromotion = useCallback(() => setPending(null), []);

  const undo = useCallback(() => {
    const s = stateRef.current;
    if (s.config.mode === "online") return;
    if (s.resignedWinner !== null || s.timeoutWinner !== null || s.agreedDraw) return;
    const len = game.history().length;
    if (len === 0) return;

    if (s.config.mode === "bot") {
      const humanHasMoved = s.playerColor === "w" ? len >= 1 : len >= 2;
      if (!humanHasMoved) return;
      cancelBotTurn();
      const pliesToUndo = game.turn() === s.playerColor ? 2 : 1;
      for (let i = 0; i < pliesToUndo; i++) {
        game.undo();
      }
      syncActiveColor(game.turn());
      setPending(null);
      sync();
      return;
    }

    game.undo();
    syncActiveColor(game.turn());
    setPending(null);
    sync();
  }, [cancelBotTurn, game, sync, syncActiveColor]);

  const resign = useCallback(() => {
    const s = stateRef.current;
    if (isMatchEnded()) return;
    if (!s.matchStarted && game.history().length === 0) return;
    cancelBotTurn();
    stopClock();
    setPending(null);
    const resigningColor: Color =
      s.config.mode === "bot" || s.config.mode === "online" ? s.playerColor : game.turn();
    const winner: Color = resigningColor === "w" ? "b" : "w";
    s.resignedWinner = winner;
    setResignedWinner(winner);
    if (s.config.mode === "online") {
      sendResign(resigningColor);
    }
    optionsRef.current?.onSound?.("game-end");
    sync();
  }, [cancelBotTurn, game, isMatchEnded, sendResign, stopClock, sync]);

  const retryBotMove = useCallback(() => {
    const s = stateRef.current;
    if (s.config.mode !== "bot" || isMatchEnded()) return;
    if (game.turn() === s.playerColor) return;
    runBotTurn(s.config.difficulty, s.config.coachMode);
  }, [game, isMatchEnded, runBotTurn]);

  const reset = useCallback(() => {
    startMatch();
  }, [startMatch]);

  const canPlayerMove =
    snapshot.status.kind === "playing" &&
    (config.mode === "online"
      ? roomState.status === "connected" && matchStarted && snapshot.turn === playerColor
      : config.mode === "local"
        ? true
        : botStatus === "idle" &&
          (!matchStarted && setupOpen
            ? config.sideChoice === "w" && snapshot.turn === "w"
            : snapshot.turn === playerColor));

  const canUndo =
    config.mode !== "online" &&
    resignedWinner === null &&
    timeoutWinner === null &&
    !agreedDraw &&
    (config.mode === "local"
      ? snapshot.history.length > 0
      : playerColor === "w"
        ? snapshot.history.length >= 1
        : snapshot.history.length >= 2);

  const canResign =
    snapshot.status.kind === "playing" &&
    (config.mode === "online"
      ? roomState.status === "connected" && matchStarted
      : matchStarted || snapshot.history.length > 0);

  useEffect(() => {
    if (!optionsRef.current?.persistMatch) return;
    savePersistedMatch({
      matchId,
      pgn: game.pgn(),
      config,
      setupOpen,
      matchStarted,
      playerColor,
      flipped,
      resignedWinner,
      timeoutWinner,
      agreedDraw,
      clock: getPersistedClock(),
    });
  }, [
    version,
    game,
    matchId,
    config,
    setupOpen,
    matchStarted,
    playerColor,
    flipped,
    resignedWinner,
    timeoutWinner,
    agreedDraw,
    getPersistedClock,
    clockControl.enabled,
    clockControl.activeColor,
  ]);

  return {
    game,
    matchId,
    ...snapshot,
    pending,
    config,
    setConfig,
    matchStarted,
    setupOpen,
    playerColor,
    flipped,
    setFlipped,
    botStatus,
    botError,
    clockStore,
    get clockState(): ClockState {
      return clockStore.getSnapshot();
    },
    roomState,
    canPlayerMove,
    canUndo,
    canResign,
    legalTargets,
    tryMove,
    confirmPromotion,
    cancelPromotion,
    undo,
    reset,
    startMatch,
    openSetup,
    resign,
    retryBotMove,
    createPrivateRoom,
    joinPrivateRoom,
    reconnectPrivateRoom,
    leavePrivateRoom,
    offerDraw,
    respondDraw,
    requestRematch,
  };
}
