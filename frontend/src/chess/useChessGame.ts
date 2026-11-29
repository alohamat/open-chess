import { Chess, type Color, type Move, type PieceSymbol, type Square } from "chess.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { resolveMoveSound, type SoundCue } from "../audio/soundEvents";
import { createStockfishEngine } from "./bot/stockfishEngine";
import { DEFAULT_BOT_ELO, type BotDifficulty, type BotEngine, type UciMove } from "./bot/types";
import { DEFAULT_COACH_DELAY_MS } from "./coachSettingsContext";
import type { AnalysisEngine } from "./review/types";

export type PromotionPiece = "q" | "r" | "b" | "n";
export type MatchMode = "local" | "bot";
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
  | { kind: "resigned"; winner: Color };

export interface BoardCell {
  square: Square;
  piece: { type: PieceSymbol; color: Color } | null;
}

export interface MatchConfig {
  mode: MatchMode;
  sideChoice: SideChoice;
  difficulty: BotDifficulty;
  coachMode: boolean;
}

export interface UseChessGameOptions {
  engineFactory?: () => BotEngine;
  analysisEngineFactory?: () => AnalysisEngine;
  minBotMoveMs?: number;
  coachMoveDelayMs?: number;
  analysisMovetimeMs?: number;
  randomColor?: () => Color;
  onSound?: (cue: SoundCue) => void;
}

const DEFAULT_CONFIG: MatchConfig = {
  mode: "bot",
  sideChoice: "w",
  difficulty: { mode: "elo", elo: DEFAULT_BOT_ELO },
  coachMode: false,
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

export function useChessGame(options?: UseChessGameOptions) {
  const [game] = useState(() => new Chess());
  const [version, setVersion] = useState(0);
  const [pending, setPending] = useState<PendingPromotion | null>(null);
  const [config, setConfigState] = useState<MatchConfig>(DEFAULT_CONFIG);
  const [setupOpen, setSetupOpen] = useState(true);
  const [matchStarted, setMatchStarted] = useState(false);
  const [playerColor, setPlayerColor] = useState<Color>("w");
  const [flipped, setFlipped] = useState(false);
  const [resignedWinner, setResignedWinner] = useState<Color | null>(null);
  const [botStatus, setBotStatus] = useState<BotStatus>("idle");
  const [botError, setBotError] = useState<string | null>(null);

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
    botStatus: "idle" as BotStatus,
  });

  const engineRef = useRef<BotEngine | null>(null);
  const engineWarmRef = useRef(false);
  const requestIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const staggerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pacingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const sync = useCallback(() => setVersion((v) => v + 1), []);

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
    };
  }, []);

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
      emitMoveSound(applied);
      sync();
    },
    [emitMoveSound, game, sync],
  );

  const runBotTurn = useCallback(
    (difficulty: BotDifficulty) => {
      if (game.isGameOver() || stateRef.current.resignedWinner !== null) return;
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

  const startMatch = useCallback(
    (override?: Partial<MatchConfig>) => {
      cancelBotTurn();
      const nextConfig: MatchConfig = override
        ? { ...stateRef.current.config, ...override }
        : stateRef.current.config;
      stateRef.current.config = nextConfig;
      setConfigState(nextConfig);

      const pickRandom = optionsRef.current?.randomColor ?? defaultRandomColor;
      const resolvedColor: Color =
        nextConfig.mode === "local"
          ? "w"
          : nextConfig.sideChoice === "random"
            ? pickRandom()
            : nextConfig.sideChoice;

      game.reset();
      engineRef.current?.newGame();
      setPending(null);

      stateRef.current.playerColor = resolvedColor;
      stateRef.current.setupOpen = false;
      stateRef.current.matchStarted = true;
      stateRef.current.resignedWinner = null;

      setPlayerColor(resolvedColor);
      setSetupOpen(false);
      setMatchStarted(true);
      setResignedWinner(null);
      if (nextConfig.mode === "bot") {
        setFlipped(resolvedColor === "b");
      } else {
        setFlipped(false);
      }
      optionsRef.current?.onSound?.("game-start");
      sync();

      if (nextConfig.mode === "bot" && game.turn() !== resolvedColor) {
        runBotTurn(nextConfig.difficulty);
      }
    },
    [cancelBotTurn, game, runBotTurn, sync],
  );

  const openSetup = useCallback(() => {
    cancelBotTurn();
    game.reset();
    engineRef.current?.newGame();
    setPending(null);
    stateRef.current.setupOpen = true;
    stateRef.current.matchStarted = false;
    stateRef.current.resignedWinner = null;
    setSetupOpen(true);
    setMatchStarted(false);
    setResignedWinner(null);
    setFlipped(false);
    sync();
  }, [cancelBotTurn, game, sync]);

  const canMoveNow = useCallback((): boolean => {
    const s = stateRef.current;
    if (s.resignedWinner !== null || game.isGameOver()) return false;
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
  }, [game, resignedWinner, version]);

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
      setMatchStarted(true);
      setSetupOpen(false);
      setPlayerColor("w");
      setFlipped(false);
    }
  }, []);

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
      emitMoveSound(applied);
      sync();
      const s = stateRef.current;
      if (s.config.mode === "bot" && !game.isGameOver() && game.turn() !== s.playerColor) {
        runBotTurn(s.config.difficulty);
      }
      return true;
    },
    [canMoveNow, emitMoveSound, ensureImplicitStartOnMove, game, runBotTurn, sync],
  );

  const confirmPromotion = useCallback(
    (piece: PromotionPiece) => {
      if (!pending || !canMoveNow()) return;
      const applied = game.move({ from: pending.from, to: pending.to, promotion: piece });
      setPending(null);
      emitMoveSound(applied);
      sync();
      const s = stateRef.current;
      if (s.config.mode === "bot" && !game.isGameOver() && game.turn() !== s.playerColor) {
        runBotTurn(s.config.difficulty);
      }
    },
    [canMoveNow, emitMoveSound, game, pending, runBotTurn, sync],
  );

  const cancelPromotion = useCallback(() => setPending(null), []);

  const undo = useCallback(() => {
    const s = stateRef.current;
    if (s.resignedWinner !== null) return;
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
    if (s.resignedWinner !== null || game.isGameOver()) return;
    if (!s.matchStarted && game.history().length === 0) return;
    cancelBotTurn();
    setPending(null);
    const winner: Color =
      s.config.mode === "bot"
        ? s.playerColor === "w"
          ? "b"
          : "w"
        : game.turn() === "w"
          ? "b"
          : "w";
    s.resignedWinner = winner;
    setResignedWinner(winner);
    optionsRef.current?.onSound?.("game-end");
    sync();
  }, [cancelBotTurn, game, sync]);

  const retryBotMove = useCallback(() => {
    const s = stateRef.current;
    if (s.config.mode !== "bot" || s.resignedWinner !== null || game.isGameOver()) return;
    if (game.turn() === s.playerColor) return;
    runBotTurn(s.config.difficulty);
  }, [game, runBotTurn]);

  const reset = useCallback(() => {
    startMatch();
  }, [startMatch]);

  const canPlayerMove =
    snapshot.status.kind === "playing" &&
    (config.mode === "local"
      ? true
      : botStatus === "idle" &&
        (!matchStarted && setupOpen
          ? config.sideChoice === "w" && snapshot.turn === "w"
          : snapshot.turn === playerColor));

  const canUndo =
    resignedWinner === null &&
    (config.mode === "local"
      ? snapshot.history.length > 0
      : playerColor === "w"
        ? snapshot.history.length >= 1
        : snapshot.history.length >= 2);

  const canResign =
    snapshot.status.kind === "playing" && (matchStarted || snapshot.history.length > 0);

  return {
    game,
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
  };
}
