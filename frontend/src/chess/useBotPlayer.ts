import type { Chess, Move } from "chess.js";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { createStockfishEngine } from "./bot/stockfishEngine";
import type { BotDifficulty, BotEngine, UciMove } from "./bot/types";
import { DEFAULT_COACH_DELAY_MS } from "./coachSettingsContext";
import type { BotStatus } from "./types";

export interface UseBotPlayerOptions {
  game: Chess;
  engineFactory?: () => BotEngine;
  minBotMoveMs?: number;
  coachMoveDelayMs?: number;
  canRunTurn: () => boolean;
  onMoveApplied: (applied: Move) => void;
}

export interface BotPlayerController {
  botStatus: BotStatus;
  botError: string | null;
  botStatusRef: RefObject<BotStatus>;
  runBotTurn: (difficulty: BotDifficulty, isCoach: boolean) => void;
  cancelBotTurn: () => void;
  notifyNewGame: () => void;
}

export function useBotPlayer({
  game,
  engineFactory,
  minBotMoveMs,
  coachMoveDelayMs,
  canRunTurn,
  onMoveApplied,
}: UseBotPlayerOptions): BotPlayerController {
  const [botStatus, setBotStatus] = useState<BotStatus>("idle");
  const [botError, setBotError] = useState<string | null>(null);
  const botStatusRef = useRef<BotStatus>("idle");

  const engineRef = useRef<BotEngine | null>(null);
  const engineWarmRef = useRef(false);
  const requestIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const staggerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pacingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const callbacksRef = useRef({
    engineFactory,
    minBotMoveMs,
    coachMoveDelayMs,
    canRunTurn,
    onMoveApplied,
  });
  useEffect(() => {
    callbacksRef.current = {
      engineFactory,
      minBotMoveMs,
      coachMoveDelayMs,
      canRunTurn,
      onMoveApplied,
    };
  });

  const getEngine = useCallback((): BotEngine => {
    if (!engineRef.current) {
      const factory = callbacksRef.current.engineFactory ?? (() => createStockfishEngine());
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
    botStatusRef.current = "idle";
    setBotStatus("idle");
    setBotError(null);
  }, []);

  const notifyNewGame = useCallback(() => {
    engineRef.current?.newGame();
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

  const applyBotMove = useCallback(
    (move: UciMove, reqId: number) => {
      if (requestIdRef.current !== reqId) return;
      pacingTimerRef.current = null;
      abortRef.current = null;
      const applied = game.move({ from: move.from, to: move.to, promotion: move.promotion });
      engineWarmRef.current = true;
      botStatusRef.current = "idle";
      setBotStatus("idle");
      setBotError(null);
      callbacksRef.current.onMoveApplied(applied);
    },
    [game],
  );

  const runBotTurn = useCallback(
    (difficulty: BotDifficulty, isCoach: boolean) => {
      if (!callbacksRef.current.canRunTurn()) {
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
      botStatusRef.current = nextStatus;
      setBotStatus(nextStatus);
      setBotError(null);

      const startedAt = Date.now();
      const fen = game.fen();
      const { minBotMoveMs: explicitMinMs, coachMoveDelayMs: coachDelay } = callbacksRef.current;
      const minMs =
        explicitMinMs ?? (isCoach ? (coachDelay ?? DEFAULT_COACH_DELAY_MS) : 300);
      const staggerMs =
        explicitMinMs === undefined && isCoach && minMs >= 1000 && game.history().length > 0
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
            botStatusRef.current = "error";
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

  return {
    botStatus,
    botError,
    botStatusRef,
    runBotTurn,
    cancelBotTurn,
    notifyNewGame,
  };
}
