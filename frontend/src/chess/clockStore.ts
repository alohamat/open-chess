import type { Color } from "chess.js";

export interface ClockState {
  enabled: boolean;
  whiteMs: number;
  blackMs: number;
  activeColor: Color | null;
}

export const INITIAL_CLOCK_STATE: ClockState = {
  enabled: false,
  whiteMs: 0,
  blackMs: 0,
  activeColor: null,
};

export interface ClockStore {
  getSnapshot: () => ClockState;
  subscribe: (listener: () => void) => () => void;
}

export interface MutableClockStore extends ClockStore {
  setSnapshot: (next: ClockState) => void;
}

export function createClockStore(initial: ClockState = INITIAL_CLOCK_STATE): MutableClockStore {
  let snapshot: ClockState = initial;
  const listeners = new Set<() => void>();

  return {
    getSnapshot() {
      return snapshot;
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    setSnapshot(next: ClockState) {
      if (
        snapshot.enabled === next.enabled &&
        snapshot.whiteMs === next.whiteMs &&
        snapshot.blackMs === next.blackMs &&
        snapshot.activeColor === next.activeColor
      ) {
        return;
      }
      snapshot = next;
      for (const listener of listeners) {
        listener();
      }
    },
  };
}
