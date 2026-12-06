import { Chess, type Color, type Move } from "chess.js";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { createPeerRoomTransport, isRoomMessage } from "./multiplayer/peerTransport";
import {
  extractRoomCode,
  generateRoomCode,
  type RoomConnectionStatus,
  type RoomMessage,
  type RoomRole,
  type RoomTransport,
  type RoomTransportFactory,
} from "./multiplayer/types";
import type { TimeControl } from "./timeControl";
import {
  INITIAL_ROOM_STATE,
  type MatchConfig,
  type PromotionPiece,
  type RoomState,
} from "./types";
import type { ChessClockController } from "./useChessClock";

export interface RoomMeta {
  roomStatus: RoomConnectionStatus;
  roomRole: RoomRole | null;
  roomCode: string | null;
  drawOfferFrom: Color | null;
  drawOfferSent: boolean;
  rematchRequested: boolean;
  rematchSent: boolean;
  needsResync: boolean;
  peerLeft: boolean;
}

export interface UsePrivateRoomOptions {
  game: Chess;
  clock: Pick<
    ChessClockController,
    | "stopClock"
    | "syncActiveColor"
    | "setRemoteClock"
    | "reconcileRemoteMoveClock"
    | "validateAndApplyRemoteTimeout"
    | "getClockTimes"
  >;
  roomTransportFactory?: RoomTransportFactory;
  randomColor?: () => Color;
  getMatchContext: () => {
    config: MatchConfig;
    matchStarted: boolean;
    playerColor: Color;
    isMatchOver: boolean;
  };
  onConfigChange: (next: MatchConfig) => void;
  onBeforeAttach: () => void;
  onBeginOnlineMatch: (playerColor: Color, tc: TimeControl, initialFen?: string) => void;
  onRemoteMoveApplied: (applied: Move) => void;
  onRemoteStateSynced: () => void;
  onRemoteResign: (winner: Color) => void;
  onRemoteTimeout: (winner: Color) => void;
  onAgreedDraw: () => void;
  onLeaveReset: () => void;
}

export interface PrivateRoomController {
  roomState: RoomState;
  roomMetaRef: RefObject<RoomMeta>;
  closeRoomTransport: () => void;
  createPrivateRoom: (override?: Partial<MatchConfig>) => string;
  joinPrivateRoom: (rawInput: string) => boolean;
  reconnectPrivateRoom: () => void;
  leavePrivateRoom: () => void;
  sendMove: (applied: Move) => void;
  sendResign: (resigningColor: Color) => void;
  sendTimeout: (winner: Color) => void;
  offerDraw: () => void;
  respondDraw: (accept: boolean) => void;
  requestRematch: () => void;
  resetRoundRoomFlags: () => void;
}

function defaultRandomColor(): Color {
  return Math.random() < 0.5 ? "w" : "b";
}

export function usePrivateRoom({
  game,
  clock,
  roomTransportFactory,
  randomColor,
  getMatchContext,
  onConfigChange,
  onBeforeAttach,
  onBeginOnlineMatch,
  onRemoteMoveApplied,
  onRemoteStateSynced,
  onRemoteResign,
  onRemoteTimeout,
  onAgreedDraw,
  onLeaveReset,
}: UsePrivateRoomOptions): PrivateRoomController {
  const [roomState, setRoomState] = useState<RoomState>(INITIAL_ROOM_STATE);

  const roomMetaRef = useRef<RoomMeta>({
    roomStatus: "idle",
    roomRole: null,
    roomCode: null,
    drawOfferFrom: null,
    drawOfferSent: false,
    rematchRequested: false,
    rematchSent: false,
    needsResync: false,
    peerLeft: false,
  });

  const transportRef = useRef<RoomTransport | null>(null);
  const transportUnsubsRef = useRef<(() => void)[]>([]);

  const depsRef = useRef({
    clock,
    roomTransportFactory,
    randomColor,
    getMatchContext,
    onConfigChange,
    onBeforeAttach,
    onBeginOnlineMatch,
    onRemoteMoveApplied,
    onRemoteStateSynced,
    onRemoteResign,
    onRemoteTimeout,
    onAgreedDraw,
    onLeaveReset,
  });
  useEffect(() => {
    depsRef.current = {
      clock,
      roomTransportFactory,
      randomColor,
      getMatchContext,
      onConfigChange,
      onBeforeAttach,
      onBeginOnlineMatch,
      onRemoteMoveApplied,
      onRemoteStateSynced,
      onRemoteResign,
      onRemoteTimeout,
      onAgreedDraw,
      onLeaveReset,
    };
  });

  const resetRoundRoomFlags = useCallback(() => {
    roomMetaRef.current.drawOfferFrom = null;
    roomMetaRef.current.drawOfferSent = false;
    roomMetaRef.current.rematchRequested = false;
    roomMetaRef.current.rematchSent = false;
    setRoomState((prev) => ({
      ...prev,
      drawOfferFrom: null,
      drawOfferSent: false,
      rematchRequested: false,
      rematchSent: false,
    }));
  }, []);

  const closeRoomTransport = useCallback(() => {
    for (const unsub of transportUnsubsRef.current) {
      unsub();
    }
    transportUnsubsRef.current = [];
    if (transportRef.current) {
      try {
        transportRef.current.send({ type: "leave" });
      } catch {
        // Ignore send errors on close.
      }
      transportRef.current.close();
      transportRef.current = null;
    }
    roomMetaRef.current = {
      roomStatus: "idle",
      roomRole: null,
      roomCode: null,
      drawOfferFrom: null,
      drawOfferSent: false,
      rematchRequested: false,
      rematchSent: false,
      needsResync: false,
      peerLeft: false,
    };
    setRoomState(INITIAL_ROOM_STATE);
  }, []);

  useEffect(() => {
    return () => {
      for (const unsub of transportUnsubsRef.current) {
        unsub();
      }
      transportUnsubsRef.current = [];
      transportRef.current?.close();
      transportRef.current = null;
    };
  }, []);

  const handleRoomMessage = useCallback(
    (msg: RoomMessage) => {
      if (!isRoomMessage(msg)) return;
      const deps = depsRef.current;
      const ctx = deps.getMatchContext();
      const meta = roomMetaRef.current;
      if (ctx.config.mode !== "online" || meta.roomRole === null) return;

      switch (msg.type) {
        case "hello": {
          if (meta.roomRole !== "host" || msg.role !== "guest") return;
          if (!ctx.matchStarted) {
            const pickRandom = deps.randomColor ?? defaultRandomColor;
            const hostColor: Color =
              ctx.config.sideChoice === "random" ? pickRandom() : ctx.config.sideChoice;
            const tc = ctx.config.timeControl;
            deps.onBeginOnlineMatch(hostColor, tc);
            const times = deps.clock.getClockTimes();
            transportRef.current?.send({
              type: "match-init",
              hostColor,
              timeControl: tc,
              fen: game.fen(),
              whiteMs: times.whiteMs,
              blackMs: times.blackMs,
              turn: game.turn(),
            });
            break;
          }
          // Mid-match reconnect resync: only allowed after an observed disconnect.
          if (!meta.needsResync || ctx.isMatchOver) return;
          meta.needsResync = false;
          meta.peerLeft = false;
          deps.clock.syncActiveColor(game.turn());
          const times = deps.clock.getClockTimes();
          transportRef.current?.send({
            type: "state-sync",
            hostColor: ctx.playerColor,
            timeControl: ctx.config.timeControl,
            fen: game.fen(),
            pgn: game.pgn(),
            whiteMs: times.whiteMs,
            blackMs: times.blackMs,
            turn: game.turn(),
          });
          break;
        }
        case "match-init": {
          if (meta.roomRole !== "guest" || ctx.matchStarted) return;
          let fenTurn: Color;
          try {
            const probe = new Chess();
            probe.load(msg.fen);
            if (probe.isGameOver()) return;
            fenTurn = probe.turn();
          } catch {
            return;
          }
          if (fenTurn !== msg.turn) return;
          const guestColor: Color = msg.hostColor === "w" ? "b" : "w";
          deps.onConfigChange({
            ...ctx.config,
            mode: "online",
            timeControl: msg.timeControl,
          });
          deps.onBeginOnlineMatch(guestColor, msg.timeControl, msg.fen);
          deps.clock.setRemoteClock(msg.whiteMs, msg.blackMs, msg.turn);
          break;
        }
        case "state-sync": {
          if (
            meta.roomRole !== "guest" ||
            meta.roomStatus !== "connected" ||
            !ctx.matchStarted ||
            ctx.isMatchOver ||
            !meta.needsResync
          ) {
            return;
          }
          const expectedHostColor: Color = ctx.playerColor === "w" ? "b" : "w";
          if (
            msg.hostColor !== expectedHostColor ||
            msg.timeControl.id !== ctx.config.timeControl.id
          ) {
            return;
          }
          let probeFen: string;
          let probeTurn: Color;
          try {
            const probe = new Chess();
            probe.load(msg.fen);
            probeFen = probe.fen();
            probeTurn = probe.turn();
          } catch {
            return;
          }
          if (probeTurn !== msg.turn) return;

          let loadedFromPgn = false;
          if (msg.pgn && msg.pgn.trim().length > 0) {
            try {
              const pgnProbe = new Chess();
              pgnProbe.loadPgn(msg.pgn);
              if (pgnProbe.fen() === probeFen) {
                game.loadPgn(msg.pgn);
                loadedFromPgn = true;
              }
            } catch {
              // Fall back to FEN restore below.
            }
          }
          if (!loadedFromPgn) {
            game.load(msg.fen);
          }

          meta.needsResync = false;
          meta.peerLeft = false;
          meta.drawOfferFrom = null;
          meta.drawOfferSent = false;
          setRoomState((prev) => ({
            ...prev,
            drawOfferFrom: null,
            drawOfferSent: false,
          }));
          deps.clock.setRemoteClock(
            msg.whiteMs,
            msg.blackMs,
            game.isGameOver() ? null : msg.turn,
          );
          deps.onRemoteStateSynced();
          break;
        }
        case "move": {
          if (meta.roomStatus !== "connected" || !ctx.matchStarted || ctx.isMatchOver) {
            return;
          }
          if (game.turn() === ctx.playerColor) {
            return;
          }
          const opponentColor: Color = ctx.playerColor === "w" ? "b" : "w";
          try {
            const applied = game.move({
              from: msg.from,
              to: msg.to,
              promotion: msg.promotion,
            });
            const overAfterMove = game.isGameOver();
            deps.clock.reconcileRemoteMoveClock(
              opponentColor,
              msg.whiteMs,
              msg.blackMs,
              game.turn(),
              overAfterMove,
            );
            meta.drawOfferFrom = null;
            meta.drawOfferSent = false;
            setRoomState((prev) => ({
              ...prev,
              drawOfferFrom: null,
              drawOfferSent: false,
            }));
            deps.onRemoteMoveApplied(applied);
          } catch {
            // Ignore malformed or out-of-sync moves.
          }
          break;
        }
        case "resign": {
          if (meta.roomStatus !== "connected" || !ctx.matchStarted || ctx.isMatchOver) return;
          if (msg.color === ctx.playerColor) return;
          const winner: Color = msg.color === "w" ? "b" : "w";
          deps.clock.stopClock();
          deps.onRemoteResign(winner);
          break;
        }
        case "timeout": {
          if (meta.roomStatus !== "connected" || !ctx.matchStarted || ctx.isMatchOver) return;
          if (!deps.clock.validateAndApplyRemoteTimeout(msg.winner)) return;
          deps.onRemoteTimeout(msg.winner);
          break;
        }
        case "draw-offer": {
          if (meta.roomStatus !== "connected" || !ctx.matchStarted || ctx.isMatchOver) return;
          if (msg.from === ctx.playerColor) return;
          meta.drawOfferFrom = msg.from;
          setRoomState((prev) => ({ ...prev, drawOfferFrom: msg.from }));
          break;
        }
        case "draw-response": {
          if (meta.roomStatus !== "connected" || !ctx.matchStarted || ctx.isMatchOver) return;
          if (!meta.drawOfferSent) return;
          meta.drawOfferFrom = null;
          meta.drawOfferSent = false;
          setRoomState((prev) => ({
            ...prev,
            drawOfferFrom: null,
            drawOfferSent: false,
          }));
          if (msg.accepted) {
            deps.clock.stopClock();
            deps.onAgreedDraw();
          }
          break;
        }
        case "rematch-request": {
          if (meta.roomStatus !== "connected" || !ctx.matchStarted || !ctx.isMatchOver) return;
          if (meta.roomRole === "host" && meta.rematchSent) {
            const nextHostColor: Color = ctx.playerColor === "w" ? "b" : "w";
            const tc = ctx.config.timeControl;
            deps.onBeginOnlineMatch(nextHostColor, tc);
            transportRef.current?.send({
              type: "rematch-accept",
              hostColor: nextHostColor,
              timeControl: tc,
            });
            return;
          }
          meta.rematchRequested = true;
          setRoomState((prev) => ({ ...prev, rematchRequested: true }));
          break;
        }
        case "rematch-accept": {
          if (
            meta.roomRole !== "guest" ||
            meta.roomStatus !== "connected" ||
            !ctx.matchStarted ||
            !ctx.isMatchOver ||
            !meta.rematchSent
          ) {
            return;
          }
          const guestColor: Color = msg.hostColor === "w" ? "b" : "w";
          deps.onConfigChange({
            ...ctx.config,
            mode: "online",
            timeControl: msg.timeControl,
          });
          deps.onBeginOnlineMatch(guestColor, msg.timeControl);
          break;
        }
        case "leave": {
          if (meta.roomStatus === "connected") {
            deps.clock.stopClock();
            meta.roomStatus = "disconnected";
            meta.peerLeft = true;
            meta.needsResync = false;
            setRoomState((prev) => ({
              ...prev,
              status: "disconnected",
              error: "O oponente saiu da sala.",
            }));
          }
          break;
        }
      }
    },
    [game],
  );

  const attachRoomTransport = useCallback(
    (role: RoomRole, code: string) => {
      closeRoomTransport();
      const factory = depsRef.current.roomTransportFactory ?? createPeerRoomTransport;
      const transport = factory({ role, code });
      transportRef.current = transport;
      const initialStatus: RoomConnectionStatus = role === "host" ? "creating" : "joining";
      roomMetaRef.current = {
        roomRole: role,
        roomCode: code,
        roomStatus: initialStatus,
        drawOfferFrom: null,
        drawOfferSent: false,
        rematchRequested: false,
        rematchSent: false,
        needsResync: false,
        peerLeft: false,
      };

      setRoomState({
        active: true,
        role,
        code,
        status: initialStatus,
        error: null,
        drawOfferFrom: null,
        drawOfferSent: false,
        rematchRequested: false,
        rematchSent: false,
      });

      const unsubState = transport.onStateChange((next) => {
        roomMetaRef.current.roomStatus = next.status;
        if (next.status === "disconnected" || next.status === "error") {
          depsRef.current.clock.stopClock();
          const ctx = depsRef.current.getMatchContext();
          if (ctx.matchStarted && !ctx.isMatchOver && !roomMetaRef.current.peerLeft) {
            roomMetaRef.current.needsResync = true;
          }
        }
        setRoomState((prev) => ({
          ...prev,
          status: next.status,
          error: next.error ?? null,
        }));
      });

      const unsubMsg = transport.onMessage(handleRoomMessage);
      transportUnsubsRef.current = [unsubState, unsubMsg];
    },
    [closeRoomTransport, handleRoomMessage],
  );

  const createPrivateRoom = useCallback(
    (override?: Partial<MatchConfig>) => {
      const deps = depsRef.current;
      deps.onBeforeAttach();
      const ctx = deps.getMatchContext();
      deps.onConfigChange({
        ...ctx.config,
        ...override,
        mode: "online",
      });
      const code = generateRoomCode();
      attachRoomTransport("host", code);
      return code;
    },
    [attachRoomTransport],
  );

  const joinPrivateRoom = useCallback(
    (rawInput: string): boolean => {
      const code = extractRoomCode(rawInput);
      if (!code) {
        setRoomState((prev) => ({
          ...prev,
          status: "error",
          error: "Código de sala inválido. Verifique e tente novamente.",
        }));
        return false;
      }
      const deps = depsRef.current;
      deps.onBeforeAttach();
      const ctx = deps.getMatchContext();
      deps.onConfigChange({
        ...ctx.config,
        mode: "online",
      });
      attachRoomTransport("guest", code);
      return true;
    },
    [attachRoomTransport],
  );

  const reconnectPrivateRoom = useCallback(() => {
    const meta = roomMetaRef.current;
    if (!meta.roomRole || !meta.roomCode || !transportRef.current) return;
    if (meta.roomStatus === "connected") return;
    const ctx = depsRef.current.getMatchContext();
    if (ctx.matchStarted && !ctx.isMatchOver) {
      meta.needsResync = true;
      meta.peerLeft = false;
    }
    transportRef.current.reconnect?.();
  }, []);

  const leavePrivateRoom = useCallback(() => {
    closeRoomTransport();
    depsRef.current.clock.stopClock();
    depsRef.current.onLeaveReset();
  }, [closeRoomTransport]);

  const sendMove = useCallback((applied: Move) => {
    const times = depsRef.current.clock.getClockTimes();
    transportRef.current?.send({
      type: "move",
      from: applied.from,
      to: applied.to,
      promotion: applied.promotion as PromotionPiece | undefined,
      whiteMs: times.whiteMs,
      blackMs: times.blackMs,
    });
    roomMetaRef.current.drawOfferFrom = null;
    roomMetaRef.current.drawOfferSent = false;
    setRoomState((prev) => ({
      ...prev,
      drawOfferFrom: null,
      drawOfferSent: false,
    }));
  }, []);

  const sendResign = useCallback((resigningColor: Color) => {
    transportRef.current?.send({ type: "resign", color: resigningColor });
  }, []);

  const sendTimeout = useCallback((winner: Color) => {
    transportRef.current?.send({ type: "timeout", winner });
  }, []);

  const offerDraw = useCallback(() => {
    const ctx = depsRef.current.getMatchContext();
    const meta = roomMetaRef.current;
    if (ctx.config.mode !== "online" || meta.roomStatus !== "connected" || !ctx.matchStarted) {
      return;
    }
    if (ctx.isMatchOver) return;
    meta.drawOfferSent = true;
    transportRef.current?.send({ type: "draw-offer", from: ctx.playerColor });
    setRoomState((prev) => ({ ...prev, drawOfferSent: true }));
  }, []);

  const respondDraw = useCallback((accept: boolean) => {
    const deps = depsRef.current;
    const ctx = deps.getMatchContext();
    const meta = roomMetaRef.current;
    if (
      ctx.config.mode !== "online" ||
      meta.roomStatus !== "connected" ||
      !ctx.matchStarted ||
      meta.drawOfferFrom === null ||
      ctx.isMatchOver
    ) {
      return;
    }
    meta.drawOfferFrom = null;
    transportRef.current?.send({ type: "draw-response", accepted: accept });
    if (accept) {
      deps.clock.stopClock();
      meta.drawOfferSent = false;
      setRoomState((prev) => ({
        ...prev,
        drawOfferFrom: null,
        drawOfferSent: false,
      }));
      deps.onAgreedDraw();
    } else {
      setRoomState((prev) => ({ ...prev, drawOfferFrom: null }));
    }
  }, []);

  const requestRematch = useCallback(() => {
    const deps = depsRef.current;
    const ctx = deps.getMatchContext();
    const meta = roomMetaRef.current;
    if (
      ctx.config.mode !== "online" ||
      meta.roomStatus !== "connected" ||
      !ctx.matchStarted ||
      !ctx.isMatchOver
    ) {
      return;
    }
    if (meta.roomRole === "host" && meta.rematchRequested) {
      const nextHostColor: Color = ctx.playerColor === "w" ? "b" : "w";
      const tc = ctx.config.timeControl;
      deps.onBeginOnlineMatch(nextHostColor, tc);
      transportRef.current?.send({
        type: "rematch-accept",
        hostColor: nextHostColor,
        timeControl: tc,
      });
      return;
    }
    meta.rematchSent = true;
    transportRef.current?.send({ type: "rematch-request" });
    setRoomState((prev) => ({ ...prev, rematchSent: true }));
  }, []);

  return {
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
  };
}
