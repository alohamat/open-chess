import { createContext, useContext } from "react";
import type { useGameReview } from "./review/useGameReview";
import type { useChessGame } from "./useChessGame";

export interface BoardContextValue {
  chess: ReturnType<typeof useChessGame>;
  review: ReturnType<typeof useGameReview>;
  coachActive: boolean;
  initialRoomCode: string;
}

export const BoardContext = createContext<BoardContextValue | null>(null);

export function useBoardContext(): BoardContextValue | null {
  return useContext(BoardContext);
}
