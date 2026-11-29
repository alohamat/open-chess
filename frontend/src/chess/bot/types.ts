import type { Square } from "chess.js";
import type { PromotionPiece } from "../useChessGame";

export const MIN_BOT_ELO = 400;
export const STOCKFISH_NATIVE_MIN_ELO = 1320;
export const MAX_BOT_ELO = 3190;
export const ELO_STEP = 10;
export const DEFAULT_BOT_ELO = 1700;
export const ELO_PRESETS = [600, 1000, 1350, 1700, 2200] as const;

export type BotDifficulty =
  | { mode: "elo"; elo: number }
  | { mode: "max" };

export interface UciMove {
  from: Square;
  to: Square;
  promotion?: PromotionPiece;
}

export interface UciTransport {
  postMessage(command: string): void;
  onMessage(listener: (line: string) => void): () => void;
  onError?(listener: (err: Error) => void): () => void;
  terminate(): void;
}

export interface ChooseMoveRequest {
  fen: string;
  difficulty: BotDifficulty;
  signal?: AbortSignal;
  movetimeMs?: number;
}

export interface BotEngine {
  chooseMove(req: ChooseMoveRequest): Promise<UciMove>;
  newGame(): void;
  cancel(): void;
  dispose(): void;
}

export function clampBotElo(elo: number): number {
  if (!Number.isFinite(elo)) return DEFAULT_BOT_ELO;
  const stepped = Math.round(elo / ELO_STEP) * ELO_STEP;
  return Math.min(MAX_BOT_ELO, Math.max(MIN_BOT_ELO, stepped));
}
