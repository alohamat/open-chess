import { createContext, useContext, useSyncExternalStore } from "react";
import { INITIAL_CLOCK_STATE, type ClockState, type ClockStore } from "./clockStore";
import type { useGameReview } from "./review/useGameReview";
import type { useChessGame } from "./useChessGame";

export interface BoardContextValue {
  chess: ReturnType<typeof useChessGame>;
  review: ReturnType<typeof useGameReview>;
  coachActive: boolean;
  initialRoomCode: string;
}

const EMPTY_CLOCK_STORE: ClockStore = {
  getSnapshot: () => INITIAL_CLOCK_STATE,
  subscribe: () => () => {},
};

export const BoardContext = createContext<BoardContextValue | null>(null);
export const BoardClockContext = createContext<ClockStore | null>(null);

export function useBoardContext(): BoardContextValue | null {
  return useContext(BoardContext);
}

export function useBoardClock(): ClockState {
  const store = useContext(BoardClockContext) ?? EMPTY_CLOCK_STORE;
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}
