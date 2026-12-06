import type { Color } from "chess.js";
import { useCallback, useEffect, useRef, useState } from "react";
import { createClockStore, INITIAL_CLOCK_STATE, type ClockStore } from "./clockStore";
import type { PersistedClock } from "./matchPersistence";
import type { TimeControl } from "./timeControl";

export const REMOTE_CLOCK_SYNC_TOLERANCE_MS = 2_000;
export const REMOTE_TIMEOUT_TOLERANCE_MS = 2_000;

export interface UseChessClockOptions {
  initialClock?: PersistedClock;
  canTick: boolean;
  clockTickMs?: number;
  onTimeout: (winner: Color) => void;
}

export interface ChessClockController {
  clockStore: ClockStore;
  clockControl: { enabled: boolean; activeColor: Color | null };
  initClock: (tc: TimeControl, activeColor: Color | null) => void;
  stopClock: () => void;
  syncActiveColor: (activeColor: Color | null) => void;
  applyClockMove: (moverColor: Color, gameOverAfterMove: boolean) => void;
  setRemoteClock: (whiteMs: number, blackMs: number, activeColor: Color | null) => void;
  reconcileRemoteMoveClock: (
    opponentColor: Color,
    reportedWhiteMs: number,
    reportedBlackMs: number,
    nextTurn: Color,
    gameOverAfterMove: boolean,
  ) => void;
  validateAndApplyRemoteTimeout: (winner: Color) => boolean;
  getClockTimes: () => { whiteMs: number; blackMs: number };
  getPersistedClock: () => PersistedClock;
}

export function useChessClock({
  initialClock,
  canTick,
  clockTickMs,
  onTimeout,
}: UseChessClockOptions): ChessClockController {
  const [clockStore] = useState(() =>
    createClockStore(
      initialClock?.enabled
        ? {
            enabled: true,
            whiteMs: initialClock.whiteMs,
            blackMs: initialClock.blackMs,
            activeColor: initialClock.activeColor,
          }
        : INITIAL_CLOCK_STATE,
    ),
  );

  const [clockControl, setClockControl] = useState<{
    enabled: boolean;
    activeColor: Color | null;
  }>(() => ({
    enabled: initialClock?.enabled ?? false,
    activeColor: initialClock?.enabled ? initialClock.activeColor : null,
  }));

  const clockRef = useRef({
    enabled: initialClock?.enabled ?? false,
    whiteMs: initialClock?.whiteMs ?? 0,
    blackMs: initialClock?.blackMs ?? 0,
    incrementMs: initialClock?.incrementMs ?? 0,
    activeColor: initialClock?.activeColor ?? (null as Color | null),
    lastTickAt: 0,
  });

  const onTimeoutRef = useRef(onTimeout);
  const tickMsRef = useRef(clockTickMs);
  useEffect(() => {
    onTimeoutRef.current = onTimeout;
    tickMsRef.current = clockTickMs;
  });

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

  const syncActiveColor = useCallback(
    (activeColor: Color | null) => {
      const c = clockRef.current;
      if (!c.enabled) return;
      c.activeColor = activeColor;
      c.lastTickAt = Date.now();
      syncClockState();
    },
    [syncClockState],
  );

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

  const setRemoteClock = useCallback(
    (whiteMs: number, blackMs: number, activeColor: Color | null) => {
      const c = clockRef.current;
      if (!c.enabled) return;
      c.whiteMs = whiteMs;
      c.blackMs = blackMs;
      c.activeColor = activeColor;
      c.lastTickAt = Date.now();
      syncClockState();
    },
    [syncClockState],
  );

  const reconcileRemoteMoveClock = useCallback(
    (
      opponentColor: Color,
      reportedWhiteMs: number,
      reportedBlackMs: number,
      nextTurn: Color,
      gameOverAfterMove: boolean,
    ) => {
      const c = clockRef.current;
      if (!c.enabled) return;
      const now = Date.now();
      const previousOpponentMs = opponentColor === "w" ? c.whiteMs : c.blackMs;
      const elapsed =
        c.activeColor === opponentColor && c.lastTickAt > 0
          ? Math.max(0, now - c.lastTickAt)
          : 0;
      const increment = gameOverAfterMove ? 0 : c.incrementMs;
      const localOpponentMs = Math.max(0, previousOpponentMs - elapsed) + increment;
      const reportedOpponentMs = opponentColor === "w" ? reportedWhiteMs : reportedBlackMs;
      const maxAllowedOpponentMs = Math.min(
        previousOpponentMs + increment,
        localOpponentMs + REMOTE_CLOCK_SYNC_TOLERANCE_MS,
      );
      const reconciledOpponentMs =
        reportedOpponentMs <= maxAllowedOpponentMs ? reportedOpponentMs : localOpponentMs;

      if (opponentColor === "w") {
        c.whiteMs = reconciledOpponentMs;
      } else {
        c.blackMs = reconciledOpponentMs;
      }
      c.activeColor = gameOverAfterMove ? null : nextTurn;
      c.lastTickAt = now;
      syncClockState();
    },
    [syncClockState],
  );

  const validateAndApplyRemoteTimeout = useCallback(
    (winner: Color): boolean => {
      const c = clockRef.current;
      if (!c.enabled) return false;
      const flaggedColor: Color = winner === "w" ? "b" : "w";
      if (c.activeColor !== flaggedColor) return false;
      const now = Date.now();
      const elapsed = c.lastTickAt > 0 ? Math.max(0, now - c.lastTickAt) : 0;
      const baseRemainingMs = flaggedColor === "w" ? c.whiteMs : c.blackMs;
      const liveRemainingMs = Math.max(0, baseRemainingMs - elapsed);
      if (liveRemainingMs > REMOTE_TIMEOUT_TOLERANCE_MS) return false;

      if (flaggedColor === "w") {
        c.whiteMs = 0;
      } else {
        c.blackMs = 0;
      }
      stopClock();
      return true;
    },
    [stopClock],
  );

  const getClockTimes = useCallback(
    () => ({
      whiteMs: clockRef.current.whiteMs,
      blackMs: clockRef.current.blackMs,
    }),
    [],
  );

  const getPersistedClock = useCallback(
    (): PersistedClock => ({
      enabled: clockRef.current.enabled,
      whiteMs: clockRef.current.whiteMs,
      blackMs: clockRef.current.blackMs,
      incrementMs: clockRef.current.incrementMs,
      activeColor: clockRef.current.activeColor,
    }),
    [],
  );

  // Clock ticker interval
  useEffect(() => {
    if (!clockControl.enabled || !clockControl.activeColor || !canTick) return;

    const tickMs = tickMsRef.current ?? 100;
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
        onTimeoutRef.current(winner);
        return;
      }

      syncClockState();
    }, tickMs);

    return () => clearInterval(timer);
  }, [canTick, clockControl.activeColor, clockControl.enabled, syncClockState]);

  return {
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
  };
}
