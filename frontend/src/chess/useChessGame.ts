import { Chess, type Color, type Move, type PieceSymbol, type Square } from "chess.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { resolveMoveSound, type SoundCue } from "../audio/soundEvents";
import { createStockfishEngine } from "./bot/stockfishEngine";
import { DEFAULT_BOT_ELO, type BotDifficulty, type BotEngine, type UciMove } from "./bot/types";
import {
  createClockStore,
  INITIAL_CLOCK_STATE,
  type ClockState,
  type ClockStore,
} from "./clockStore";
import { DEFAULT_COACH_DELAY_MS } from "./coachSettingsContext";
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
import type { AnalysisEngine } from "./review/types";
import { UNTIMED_CONTROL, type TimeControl } from "./timeControl";

export type PromotionPiece = "q" | "r" | "b" | "n";
export type MatchMode = "local" | "bot" | "online";
export type SideChoice = "w" | "b" | "random";
export type BotStatus = "idle" | "loading" | "thinking" | "error";

export interface PendingPromotion {
  from: Square;
  to: Square;
}

export type GameStatus =
  | { kind: "playing"; turn: Color; check: boolean }
  | { kind: "checkmate"; winner: Color }
  | { kind: "draw"; reason: string }
  | { kind: "resigned"; winner: Color }
  | { kind: "timeout"; winner: Color };

export interface BoardCell {
  square: Square;
  piece: { type: PieceSymbol; color: Color } | null;
}

export interface MatchConfig {
  mode: MatchMode;
  sideChoice: SideChoice;
  difficulty: BotDifficulty;
  coachMode: boolean;
  timeControl: TimeControl;
}

export type { ClockState, ClockStore } from "./clockStore";

export interface RoomState {
  active: boolean;
  role: RoomRole | null;
  code: string | null;
  status: RoomConnectionStatus;
  error: string | null;
  drawOfferFrom: Color | null;
  drawOfferSent: boolean;
  rematchRequested: boolean;
  rematchSent: boolean;
}

export interface UseChessGameOptions {
  engineFactory?: () => BotEngine;
  analysisEngineFactory?: () => AnalysisEngine;
  roomTransportFactory?: RoomTransportFactory;
  minBotMoveMs?: number;
  coachMoveDelayMs?: number;
  analysisMovetimeMs?: number;
  clockTickMs?: number;
  randomColor?: () => Color;
  onSound?: (cue: SoundCue) => void;
  persistMatch?: boolean;
}

export const CURRENT_MATCH_STORAGE_KEY = "open-chess:current-match";

interface PersistedClock {
  enabled: boolean;
  whiteMs: number;
  blackMs: number;
  incrementMs: number;
  activeColor: Color | null;
  savedAt: number;
}

interface PersistedMatchPayload {
  version: 1;
  matchId: string;
  pgn: string;
  config: MatchConfig;
  setupOpen: boolean;
  matchStarted: boolean;
  playerColor: Color;
  flipped: boolean;
  resignedWinner: Color | null;
  timeoutWinner: Color | null;
  agreedDraw: boolean;
  clock: PersistedClock;
}

interface RestoredMatch {
  game: Chess;
  matchId: string;
  config: MatchConfig;
  setupOpen: boolean;
  matchStarted: boolean;
  playerColor: Color;
  flipped: boolean;
  resignedWinner: Color | null;
  timeoutWinner: Color | null;
  agreedDraw: boolean;
  clock: PersistedClock;
}

function loadPersistedMatch(): RestoredMatch | null {
  try {
    const raw = localStorage.getItem(CURRENT_MATCH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedMatchPayload>;
    if (
      parsed.version !== 1 ||
      typeof parsed.matchId !== "string" ||
      typeof parsed.pgn !== "string" ||
      !parsed.config ||
      parsed.config.mode === "online"
    ) {
      return null;
    }
    const game = new Chess();
    if (parsed.pgn.trim().length > 0) {
      game.loadPgn(parsed.pgn);
    }
    return {
      game,
      matchId: parsed.matchId,
      config: parsed.config,
      setupOpen: Boolean(parsed.setupOpen),
      matchStarted: Boolean(parsed.matchStarted),
      playerColor: parsed.playerColor === "b" ? "b" : "w",
      flipped: Boolean(parsed.flipped),
      resignedWinner:
        parsed.resignedWinner === "w" || parsed.resignedWinner === "b"
          ? parsed.resignedWinner
          : null,
      timeoutWinner:
        parsed.timeoutWinner === "w" || parsed.timeoutWinner === "b"
          ? parsed.timeoutWinner
          : null,
      agreedDraw: Boolean(parsed.agreedDraw),
      clock: parsed.clock ?? {
        enabled: false,
        whiteMs: 0,
        blackMs: 0,
        incrementMs: 0,
        activeColor: null,
        savedAt: Date.now(),
      },
    };
  } catch {
    return null;
  }
}

const DEFAULT_CONFIG: MatchConfig = {
  mode: "bot",
  sideChoice: "w",
  difficulty: { mode: "elo", elo: DEFAULT_BOT_ELO },
  coachMode: false,
  timeControl: UNTIMED_CONTROL,
};

const INITIAL_ROOM_STATE: RoomState = {
  active: false,
  role: null,
  code: null,
  status: "idle",
  error: null,
  drawOfferFrom: null,
  drawOfferSent: false,
  rematchRequested: false,
  rematchSent: false,
};

const REMOTE_CLOCK_SYNC_TOLERANCE_MS = 2_000;
const REMOTE_TIMEOUT_TOLERANCE_MS = 2_000;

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
  const [botStatus, setBotStatus] = useState<BotStatus>("idle");
  const [botError, setBotError] = useState<string | null>(null);
  const [clockStore] = useState(() =>
    createClockStore(
      restored?.clock.enabled
        ? {
            enabled: true,
            whiteMs: restored.clock.whiteMs,
            blackMs: restored.clock.blackMs,
            activeColor: restored.clock.activeColor,
          }
        : INITIAL_CLOCK_STATE,
    ),
  );
  const [clockControl, setClockControl] = useState<{
    enabled: boolean;
    activeColor: Color | null;
  }>(() => ({
    enabled: restored?.clock.enabled ?? false,
    activeColor: restored?.clock.enabled ? restored.clock.activeColor : null,
  }));
  const [roomState, setRoomState] = useState<RoomState>(INITIAL_ROOM_STATE);

  const optionsRef = useRef(options);
  useEffect(() => {
    optionsRef.current = options;
  });

  const stateRef = useRef({
    config: DEFAULT_CONFIG,
    setupOpen: true,
    matchStarted: false,
    playerColor: "w" as Color,
    resignedWinner: null as Color | null,
    timeoutWinner: null as Color | null,
    agreedDraw: false,
    botStatus: "idle" as BotStatus,
    roomStatus: "idle" as RoomConnectionStatus,
    roomRole: null as RoomRole | null,
    roomCode: null as string | null,
    drawOfferFrom: null as Color | null,
    drawOfferSent: false,
    rematchRequested: false,
    rematchSent: false,
  });

  const clockRef = useRef({
    enabled: restored?.clock.enabled ?? false,
    whiteMs: restored?.clock.whiteMs ?? 0,
    blackMs: restored?.clock.blackMs ?? 0,
    incrementMs: restored?.clock.incrementMs ?? 0,
    activeColor: restored?.clock.activeColor ?? (null as Color | null),
    lastTickAt: Date.now(),
  });

  const engineRef = useRef<BotEngine | null>(null);
  const engineWarmRef = useRef(false);
  const requestIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const staggerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pacingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const transportRef = useRef<RoomTransport | null>(null);
  const transportUnsubsRef = useRef<(() => void)[]>([]);

  const sync = useCallback(() => setVersion((v) => v + 1), []);

  const syncClockState = useCallback(() => {
    const c = clockRef.current;
    clockStore.setSnapshot({
      enabled: c.enabled,
      whiteMs: c.whiteMs,
      blackMs: c.blackMs,
      activeColor: c.activeColor,
    });
    setClockControl((prev) =>
      prev.enabled === c.enabled && prev.activeColor === c.activeColor
        ? prev
        : { enabled: c.enabled, activeColor: c.activeColor },
    );
  }, [clockStore]);

  const stopClock = useCallback(() => {
    clockRef.current.activeColor = null;
    syncClockState();
  }, [syncClockState]);

  const initClock = useCallback(
    (tc: TimeControl, activeColor: Color | null) => {
      const enabled = tc.category !== "untimed" && tc.initialMs > 0;
      clockRef.current = {
        enabled,
        whiteMs: enabled ? tc.initialMs : 0,
        blackMs: enabled ? tc.initialMs : 0,
        incrementMs: enabled ? tc.incrementMs : 0,
        activeColor: enabled ? activeColor : null,
        lastTickAt: Date.now(),
      };
      syncClockState();
    },
    [syncClockState],
  );

  const applyClockMove = useCallback(
    (moverColor: Color, gameOverAfterMove: boolean) => {
      const c = clockRef.current;
      if (!c.enabled) return;
      const now = Date.now();
      if (c.activeColor === moverColor && c.lastTickAt > 0) {
        const elapsed = Math.max(0, now - c.lastTickAt);
        if (moverColor === "w") {
          c.whiteMs = Math.max(0, c.whiteMs - elapsed);
        } else {
          c.blackMs = Math.max(0, c.blackMs - elapsed);
        }
      }
      if (!gameOverAfterMove && c.incrementMs > 0) {
        if (moverColor === "w") {
          c.whiteMs += c.incrementMs;
        } else {
          c.blackMs += c.incrementMs;
        }
      }
      c.activeColor = gameOverAfterMove ? null : moverColor === "w" ? "b" : "w";
      c.lastTickAt = now;
      syncClockState();
    },
    [syncClockState],
  );

  const getEngine = useCallback((): BotEngine => {
    if (!engineRef.current) {
      const factory = optionsRef.current?.engineFactory ?? (() => createStockfishEngine());
      engineRef.current = factory();
    }
    return engineRef.current;
  }, []);

  const cancelBotTurn = useCallback(() => {
    requestIdRef.current += 1;
    if (staggerTimerRef.current !== null) {
      clearTimeout(staggerTimerRef.current);
      staggerTimerRef.current = null;
    }
    if (pacingTimerRef.current !== null) {
      clearTimeout(pacingTimerRef.current);
      pacingTimerRef.current = null;
    }
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    stateRef.current.botStatus = "idle";
    setBotStatus("idle");
    setBotError(null);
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
    stateRef.current.roomStatus = "idle";
    stateRef.current.roomRole = null;
    stateRef.current.roomCode = null;
    stateRef.current.drawOfferFrom = null;
    stateRef.current.drawOfferSent = false;
    stateRef.current.rematchRequested = false;
    stateRef.current.rematchSent = false;
    setRoomState(INITIAL_ROOM_STATE);
  }, []);

  useEffect(() => {
    return () => {
      requestIdRef.current += 1;
      if (staggerTimerRef.current !== null) {
        clearTimeout(staggerTimerRef.current);
        staggerTimerRef.current = null;
      }
      if (pacingTimerRef.current !== null) {
        clearTimeout(pacingTimerRef.current);
        pacingTimerRef.current = null;
      }
      abortRef.current?.abort();
      abortRef.current = null;
      engineRef.current?.dispose();
      engineRef.current = null;
      for (const unsub of transportUnsubsRef.current) {
        unsub();
      }
      transportUnsubsRef.current = [];
      transportRef.current?.close();
      transportRef.current = null;
    };
  }, []);

  // Clock ticker interval
  useEffect(() => {
    if (!clockControl.enabled || !clockControl.activeColor || !matchStarted) return;
    if (
      resignedWinner !== null ||
      timeoutWinner !== null ||
      agreedDraw ||
      game.isGameOver()
    ) {
      return;
    }

    const tickMs = optionsRef.current?.clockTickMs ?? 100;
    clockRef.current.lastTickAt = Date.now();

    const timer = setInterval(() => {
      const c = clockRef.current;
      if (!c.enabled || !c.activeColor) return;
      const now = Date.now();
      const elapsed = Math.max(0, now - c.lastTickAt);
      c.lastTickAt = now;

      if (c.activeColor === "w") {
        c.whiteMs = Math.max(0, c.whiteMs - elapsed);
      } else {
        c.blackMs = Math.max(0, c.blackMs - elapsed);
      }

      if ((c.activeColor === "w" && c.whiteMs <= 0) || (c.activeColor === "b" && c.blackMs <= 0)) {
        const winner: Color = c.activeColor === "w" ? "b" : "w";
        c.activeColor = null;
        syncClockState();
        cancelBotTurn();
        setPending(null);
        stateRef.current.timeoutWinner = winner;
        setTimeoutWinner(winner);
        if (stateRef.current.config.mode === "online") {
          transportRef.current?.send({ type: "timeout", winner });
        }
        optionsRef.current?.onSound?.("game-end");
        sync();
        return;
      }

      syncClockState();
    }, tickMs);

    return () => clearInterval(timer);
  }, [
    agreedDraw,
    clockControl.activeColor,
    clockControl.enabled,
    game,
    matchStarted,
    resignedWinner,
    sync,
    syncClockState,
    timeoutWinner,
    cancelBotTurn,
  ]);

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

  const applyBotMove = useCallback(
    (move: UciMove, reqId: number) => {
      if (requestIdRef.current !== reqId) return;
      pacingTimerRef.current = null;
      abortRef.current = null;
      const applied = game.move({ from: move.from, to: move.to, promotion: move.promotion });
      engineWarmRef.current = true;
      stateRef.current.botStatus = "idle";
      setBotStatus("idle");
      setBotError(null);
      applyClockMove(applied.color, game.isGameOver());
      emitMoveSound(applied);
      sync();
    },
    [applyClockMove, emitMoveSound, game, sync],
  );

  const runBotTurn = useCallback(
    (difficulty: BotDifficulty) => {
      if (
        game.isGameOver() ||
        stateRef.current.resignedWinner !== null ||
        stateRef.current.timeoutWinner !== null ||
        stateRef.current.agreedDraw
      ) {
        return;
      }
      if (staggerTimerRef.current !== null) {
        clearTimeout(staggerTimerRef.current);
        staggerTimerRef.current = null;
      }
      if (pacingTimerRef.current !== null) {
        clearTimeout(pacingTimerRef.current);
        pacingTimerRef.current = null;
      }
      abortRef.current?.abort();

      const reqId = requestIdRef.current + 1;
      requestIdRef.current = reqId;
      const controller = new AbortController();
      abortRef.current = controller;

      const nextStatus: BotStatus = engineWarmRef.current ? "thinking" : "loading";
      stateRef.current.botStatus = nextStatus;
      setBotStatus(nextStatus);
      setBotError(null);

      const startedAt = Date.now();
      const fen = game.fen();
      const isCoach = stateRef.current.config.coachMode;
      const minMs =
        optionsRef.current?.minBotMoveMs ??
        (isCoach ? (optionsRef.current?.coachMoveDelayMs ?? DEFAULT_COACH_DELAY_MS) : 300);
      const staggerMs =
        optionsRef.current?.minBotMoveMs === undefined &&
        isCoach &&
        minMs >= 1000 &&
        game.history().length > 0
          ? 350
          : 0;

      const launchSearch = () => {
        staggerTimerRef.current = null;
        if (requestIdRef.current !== reqId || controller.signal.aborted) return;
        getEngine()
          .chooseMove({ fen, difficulty, signal: controller.signal })
          .then((move) => {
            if (requestIdRef.current !== reqId || controller.signal.aborted) return;
            const remaining = minMs - (Date.now() - startedAt);
            if (remaining > 0) {
              pacingTimerRef.current = setTimeout(() => {
                applyBotMove(move, reqId);
              }, remaining);
            } else {
              applyBotMove(move, reqId);
            }
          })
          .catch((err: unknown) => {
            if (requestIdRef.current !== reqId || controller.signal.aborted) return;
            if (err instanceof Error && err.name === "AbortError") return;
            abortRef.current = null;
            const message =
              err instanceof Error && err.message
                ? err.message
                : "Não foi possível calcular o lance do Stockfish.";
            stateRef.current.botStatus = "error";
            setBotStatus("error");
            setBotError(message);
          });
      };

      if (staggerMs > 0) {
        staggerTimerRef.current = setTimeout(launchSearch, staggerMs);
      } else {
        launchSearch();
      }
    },
    [applyBotMove, game, getEngine],
  );

  const setConfig = useCallback((patch: Partial<MatchConfig>) => {
    const next: MatchConfig = { ...stateRef.current.config, ...patch };
    stateRef.current.config = next;
    setConfigState(next);
  }, []);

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
      stateRef.current.drawOfferFrom = null;
      stateRef.current.drawOfferSent = false;
      stateRef.current.rematchRequested = false;
      stateRef.current.rematchSent = false;

      setPlayerColor(resolvedPlayerColor);
      setSetupOpen(false);
      setMatchStarted(true);
      setResignedWinner(null);
      setTimeoutWinner(null);
      setAgreedDraw(false);
      setFlipped(resolvedPlayerColor === "b");
      setRoomState((prev) => ({
        ...prev,
        drawOfferFrom: null,
        drawOfferSent: false,
        rematchRequested: false,
        rematchSent: false,
      }));
      initClock(tc, game.turn());
      optionsRef.current?.onSound?.("game-start");
      sync();
    },
    [cancelBotTurn, game, initClock, sync],
  );

  const handleRoomMessage = useCallback(
    (msg: RoomMessage) => {
      if (!isRoomMessage(msg)) return;
      const s = stateRef.current;
      if (s.config.mode !== "online" || s.roomRole === null) return;
      const isMatchOver =
        s.resignedWinner !== null ||
        s.timeoutWinner !== null ||
        s.agreedDraw ||
        game.isGameOver();

      switch (msg.type) {
        case "hello": {
          if (s.roomRole !== "host" || msg.role !== "guest" || s.matchStarted) return;
          const pickRandom = optionsRef.current?.randomColor ?? defaultRandomColor;
          const hostColor: Color =
            s.config.sideChoice === "random" ? pickRandom() : s.config.sideChoice;
          const tc = s.config.timeControl;
          beginOnlineMatch(hostColor, tc);
          transportRef.current?.send({
            type: "match-init",
            hostColor,
            timeControl: tc,
            fen: game.fen(),
            whiteMs: clockRef.current.whiteMs,
            blackMs: clockRef.current.blackMs,
            turn: game.turn(),
          });
          break;
        }
        case "match-init": {
          if (s.roomRole !== "guest" || s.matchStarted) return;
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
          const nextConfig: MatchConfig = {
            ...s.config,
            mode: "online",
            timeControl: msg.timeControl,
          };
          stateRef.current.config = nextConfig;
          setConfigState(nextConfig);
          beginOnlineMatch(guestColor, msg.timeControl, msg.fen);
          if (clockRef.current.enabled) {
            clockRef.current.whiteMs = msg.whiteMs;
            clockRef.current.blackMs = msg.blackMs;
            clockRef.current.activeColor = msg.turn;
            clockRef.current.lastTickAt = Date.now();
            syncClockState();
          }
          break;
        }
        case "move": {
          if (s.roomStatus !== "connected" || !s.matchStarted || isMatchOver) {
            return;
          }
          if (game.turn() === s.playerColor) {
            return;
          }
          const opponentColor: Color = s.playerColor === "w" ? "b" : "w";
          const c = clockRef.current;
          const previousOpponentMs = opponentColor === "w" ? c.whiteMs : c.blackMs;
          const now = Date.now();
          const elapsed =
            c.enabled && c.activeColor === opponentColor && c.lastTickAt > 0
              ? Math.max(0, now - c.lastTickAt)
              : 0;
          try {
            const applied = game.move({
              from: msg.from,
              to: msg.to,
              promotion: msg.promotion,
            });
            const overAfterMove = game.isGameOver();
            setPending(null);
            if (c.enabled) {
              const increment = overAfterMove ? 0 : c.incrementMs;
              const localOpponentMs = Math.max(0, previousOpponentMs - elapsed) + increment;
              const reportedOpponentMs = opponentColor === "w" ? msg.whiteMs : msg.blackMs;
              const maxAllowedOpponentMs = Math.min(
                previousOpponentMs + increment,
                localOpponentMs + REMOTE_CLOCK_SYNC_TOLERANCE_MS,
              );
              const reconciledOpponentMs =
                reportedOpponentMs <= maxAllowedOpponentMs
                  ? reportedOpponentMs
                  : localOpponentMs;

              if (opponentColor === "w") {
                c.whiteMs = reconciledOpponentMs;
              } else {
                c.blackMs = reconciledOpponentMs;
              }
              c.activeColor = overAfterMove ? null : game.turn();
              c.lastTickAt = now;
              syncClockState();
            }
            stateRef.current.drawOfferFrom = null;
            stateRef.current.drawOfferSent = false;
            setRoomState((prev) => ({
              ...prev,
              drawOfferFrom: null,
              drawOfferSent: false,
            }));
            emitMoveSound(applied);
            sync();
          } catch {
            // Ignore malformed or out-of-sync moves.
          }
          break;
        }
        case "resign": {
          if (s.roomStatus !== "connected" || !s.matchStarted || isMatchOver) return;
          if (msg.color === s.playerColor) return;
          const winner: Color = msg.color === "w" ? "b" : "w";
          stopClock();
          setPending(null);
          stateRef.current.resignedWinner = winner;
          setResignedWinner(winner);
          optionsRef.current?.onSound?.("game-end");
          sync();
          break;
        }
        case "timeout": {
          if (s.roomStatus !== "connected" || !s.matchStarted || isMatchOver) return;
          const c = clockRef.current;
          if (!c.enabled) return;
          const flaggedColor: Color = msg.winner === "w" ? "b" : "w";
          if (c.activeColor !== flaggedColor) return;
          const now = Date.now();
          const elapsed = c.lastTickAt > 0 ? Math.max(0, now - c.lastTickAt) : 0;
          const baseRemainingMs = flaggedColor === "w" ? c.whiteMs : c.blackMs;
          const liveRemainingMs = Math.max(0, baseRemainingMs - elapsed);
          if (liveRemainingMs > REMOTE_TIMEOUT_TOLERANCE_MS) return;

          if (flaggedColor === "w") {
            c.whiteMs = 0;
          } else {
            c.blackMs = 0;
          }
          stopClock();
          setPending(null);
          stateRef.current.timeoutWinner = msg.winner;
          setTimeoutWinner(msg.winner);
          optionsRef.current?.onSound?.("game-end");
          sync();
          break;
        }
        case "draw-offer": {
          if (s.roomStatus !== "connected" || !s.matchStarted || isMatchOver) return;
          if (msg.from === s.playerColor) return;
          stateRef.current.drawOfferFrom = msg.from;
          setRoomState((prev) => ({ ...prev, drawOfferFrom: msg.from }));
          break;
        }
        case "draw-response": {
          if (s.roomStatus !== "connected" || !s.matchStarted || isMatchOver) return;
          if (!s.drawOfferSent) return;
          stateRef.current.drawOfferFrom = null;
          stateRef.current.drawOfferSent = false;
          if (msg.accepted) {
            stopClock();
            setPending(null);
            stateRef.current.agreedDraw = true;
            setAgreedDraw(true);
            setRoomState((prev) => ({
              ...prev,
              drawOfferFrom: null,
              drawOfferSent: false,
            }));
            optionsRef.current?.onSound?.("game-end");
            sync();
          } else {
            setRoomState((prev) => ({
              ...prev,
              drawOfferFrom: null,
              drawOfferSent: false,
            }));
          }
          break;
        }
        case "rematch-request": {
          if (s.roomStatus !== "connected" || !s.matchStarted || !isMatchOver) return;
          if (s.roomRole === "host" && s.rematchSent) {
            const nextHostColor: Color = s.playerColor === "w" ? "b" : "w";
            const tc = s.config.timeControl;
            beginOnlineMatch(nextHostColor, tc);
            transportRef.current?.send({
              type: "rematch-accept",
              hostColor: nextHostColor,
              timeControl: tc,
            });
            return;
          }
          stateRef.current.rematchRequested = true;
          setRoomState((prev) => ({ ...prev, rematchRequested: true }));
          break;
        }
        case "rematch-accept": {
          if (
            s.roomRole !== "guest" ||
            s.roomStatus !== "connected" ||
            !s.matchStarted ||
            !isMatchOver ||
            !s.rematchSent
          ) {
            return;
          }
          const guestColor: Color = msg.hostColor === "w" ? "b" : "w";
          const nextConfig: MatchConfig = {
            ...s.config,
            mode: "online",
            timeControl: msg.timeControl,
          };
          stateRef.current.config = nextConfig;
          setConfigState(nextConfig);
          beginOnlineMatch(guestColor, msg.timeControl);
          break;
        }
        case "leave": {
          if (s.roomStatus === "connected") {
            stopClock();
            stateRef.current.roomStatus = "disconnected";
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
    [beginOnlineMatch, emitMoveSound, game, stopClock, sync, syncClockState],
  );

  const attachRoomTransport = useCallback(
    (role: RoomRole, code: string) => {
      closeRoomTransport();
      const factory = optionsRef.current?.roomTransportFactory ?? createPeerRoomTransport;
      const transport = factory({ role, code });
      transportRef.current = transport;
      stateRef.current.roomRole = role;
      stateRef.current.roomCode = code;
      stateRef.current.roomStatus = role === "host" ? "creating" : "joining";

      setRoomState({
        active: true,
        role,
        code,
        status: stateRef.current.roomStatus,
        error: null,
        drawOfferFrom: null,
        drawOfferSent: false,
        rematchRequested: false,
        rematchSent: false,
      });

      const unsubState = transport.onStateChange((next) => {
        stateRef.current.roomStatus = next.status;
        if (next.status === "disconnected" || next.status === "error") {
          stopClock();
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
    [closeRoomTransport, handleRoomMessage, stopClock],
  );

  const createPrivateRoom = useCallback(
    (override?: Partial<MatchConfig>) => {
      cancelBotTurn();
      const nextConfig: MatchConfig = {
        ...stateRef.current.config,
        ...override,
        mode: "online",
      };
      stateRef.current.config = nextConfig;
      setConfigState(nextConfig);
      const code = generateRoomCode();
      attachRoomTransport("host", code);
      return code;
    },
    [attachRoomTransport, cancelBotTurn],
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
      cancelBotTurn();
      const nextConfig: MatchConfig = {
        ...stateRef.current.config,
        mode: "online",
      };
      stateRef.current.config = nextConfig;
      setConfigState(nextConfig);
      attachRoomTransport("guest", code);
      return true;
    },
    [attachRoomTransport, cancelBotTurn],
  );

  const leavePrivateRoom = useCallback(() => {
    closeRoomTransport();
    stopClock();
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
  }, [closeRoomTransport, game, stopClock, sync]);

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
      engineRef.current?.newGame();
      setMatchId(createMatchId());
      setPending(null);

      stateRef.current.playerColor = resolvedColor;
      stateRef.current.setupOpen = false;
      stateRef.current.matchStarted = true;
      stateRef.current.resignedWinner = null;
      stateRef.current.timeoutWinner = null;
      stateRef.current.agreedDraw = false;
      stateRef.current.drawOfferFrom = null;
      stateRef.current.drawOfferSent = false;
      stateRef.current.rematchRequested = false;
      stateRef.current.rematchSent = false;

      setPlayerColor(resolvedColor);
      setSetupOpen(false);
      setMatchStarted(true);
      setResignedWinner(null);
      setTimeoutWinner(null);
      setAgreedDraw(false);
      if (nextConfig.mode === "bot") {
        setFlipped(resolvedColor === "b");
      } else {
        setFlipped(false);
      }
      initClock(nextConfig.timeControl, game.turn());
      optionsRef.current?.onSound?.("game-start");
      sync();

      if (nextConfig.mode === "bot" && game.turn() !== resolvedColor) {
        runBotTurn(nextConfig.difficulty);
      }
    },
    [cancelBotTurn, closeRoomTransport, createPrivateRoom, game, initClock, runBotTurn, sync],
  );

  const openSetup = useCallback(() => {
    cancelBotTurn();
    closeRoomTransport();
    stopClock();
    game.reset();
    engineRef.current?.newGame();
    setMatchId(createMatchId());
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
  }, [cancelBotTurn, closeRoomTransport, game, stopClock, sync]);

  const canMoveNow = useCallback((): boolean => {
    const s = stateRef.current;
    if (
      s.resignedWinner !== null ||
      s.timeoutWinner !== null ||
      s.agreedDraw ||
      game.isGameOver()
    ) {
      return false;
    }
    if (s.config.mode === "online") {
      return (
        s.roomStatus === "connected" &&
        s.matchStarted &&
        game.turn() === s.playerColor
      );
    }
    if (s.config.mode === "local") return true;
    if (s.botStatus !== "idle") return false;
    if (!s.matchStarted && s.setupOpen) {
      return s.config.sideChoice === "w" && game.turn() === "w";
    }
    return game.turn() === s.playerColor;
  }, [game]);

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
        transportRef.current?.send({
          type: "move",
          from: applied.from,
          to: applied.to,
          promotion: applied.promotion as PromotionPiece | undefined,
          whiteMs: clockRef.current.whiteMs,
          blackMs: clockRef.current.blackMs,
        });
        stateRef.current.drawOfferFrom = null;
        stateRef.current.drawOfferSent = false;
        setRoomState((prev) => ({
          ...prev,
          drawOfferFrom: null,
          drawOfferSent: false,
        }));
      } else if (s.config.mode === "bot" && !over && game.turn() !== s.playerColor) {
        runBotTurn(s.config.difficulty);
      }
    },
    [applyClockMove, emitMoveSound, game, runBotTurn, sync],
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
      setPending(null);
      sync();
      return;
    }

    game.undo();
    setPending(null);
    sync();
  }, [cancelBotTurn, game, sync]);

  const resign = useCallback(() => {
    const s = stateRef.current;
    if (
      s.resignedWinner !== null ||
      s.timeoutWinner !== null ||
      s.agreedDraw ||
      game.isGameOver()
    ) {
      return;
    }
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
      transportRef.current?.send({ type: "resign", color: resigningColor });
    }
    optionsRef.current?.onSound?.("game-end");
    sync();
  }, [cancelBotTurn, game, stopClock, sync]);

  const offerDraw = useCallback(() => {
    const s = stateRef.current;
    if (s.config.mode !== "online" || s.roomStatus !== "connected" || !s.matchStarted) return;
    if (s.resignedWinner !== null || s.timeoutWinner !== null || s.agreedDraw || game.isGameOver()) {
      return;
    }
    s.drawOfferSent = true;
    transportRef.current?.send({ type: "draw-offer", from: s.playerColor });
    setRoomState((prev) => ({ ...prev, drawOfferSent: true }));
  }, [game]);

  const respondDraw = useCallback(
    (accept: boolean) => {
      const s = stateRef.current;
      if (
        s.config.mode !== "online" ||
        s.roomStatus !== "connected" ||
        !s.matchStarted ||
        s.drawOfferFrom === null ||
        s.resignedWinner !== null ||
        s.timeoutWinner !== null ||
        s.agreedDraw ||
        game.isGameOver()
      ) {
        return;
      }
      s.drawOfferFrom = null;
      transportRef.current?.send({ type: "draw-response", accepted: accept });
      if (accept) {
        stopClock();
        setPending(null);
        s.agreedDraw = true;
        s.drawOfferSent = false;
        setAgreedDraw(true);
        setRoomState((prev) => ({
          ...prev,
          drawOfferFrom: null,
          drawOfferSent: false,
        }));
        optionsRef.current?.onSound?.("game-end");
        sync();
      } else {
        setRoomState((prev) => ({ ...prev, drawOfferFrom: null }));
      }
    },
    [game, stopClock, sync],
  );

  const requestRematch = useCallback(() => {
    const s = stateRef.current;
    const isMatchOver =
      s.resignedWinner !== null ||
      s.timeoutWinner !== null ||
      s.agreedDraw ||
      game.isGameOver();
    if (
      s.config.mode !== "online" ||
      s.roomStatus !== "connected" ||
      !s.matchStarted ||
      !isMatchOver
    ) {
      return;
    }
    if (s.roomRole === "host" && s.rematchRequested) {
      const nextHostColor: Color = s.playerColor === "w" ? "b" : "w";
      const tc = s.config.timeControl;
      beginOnlineMatch(nextHostColor, tc);
      transportRef.current?.send({
        type: "rematch-accept",
        hostColor: nextHostColor,
        timeControl: tc,
      });
      return;
    }
    s.rematchSent = true;
    transportRef.current?.send({ type: "rematch-request" });
    setRoomState((prev) => ({ ...prev, rematchSent: true }));
  }, [beginOnlineMatch, game]);

  const retryBotMove = useCallback(() => {
    const s = stateRef.current;
    if (
      s.config.mode !== "bot" ||
      s.resignedWinner !== null ||
      s.timeoutWinner !== null ||
      s.agreedDraw ||
      game.isGameOver()
    ) {
      return;
    }
    if (game.turn() === s.playerColor) return;
    runBotTurn(s.config.difficulty);
  }, [game, runBotTurn]);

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
    try {
      if (config.mode === "online") {
        localStorage.removeItem(CURRENT_MATCH_STORAGE_KEY);
        return;
      }
      const payload: PersistedMatchPayload = {
        version: 1,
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
        clock: {
          enabled: clockRef.current.enabled,
          whiteMs: clockRef.current.whiteMs,
          blackMs: clockRef.current.blackMs,
          incrementMs: clockRef.current.incrementMs,
          activeColor: clockRef.current.activeColor,
          savedAt: Date.now(),
        },
      };
      localStorage.setItem(CURRENT_MATCH_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      /* storage unavailable */
    }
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
    clockStore: clockStore as ClockStore,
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
    leavePrivateRoom,
    offerDraw,
    respondDraw,
    requestRematch,
  };
}
