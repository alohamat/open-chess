import type { Color, Square } from "chess.js";
import type { UciMove } from "../bot/types";

export interface PvLine {
  multipv: number;
  depth: number;
  cpWhite: number | null;
  mateWhite: number | null;
  pv: UciMove[];
}

export interface PositionEvaluation {
  fenKey: string;
  turn: Color;
  terminal: "checkmate" | "draw" | null;
  winner: Color | null;
  bestMove: UciMove | null;
  cpWhite: number | null;
  mateWhite: number | null;
  lines: PvLine[];
}

export interface EvaluateRequest {
  fen: string;
  movetimeMs?: number;
  depth?: number;
  multiPv?: 1 | 2;
  signal?: AbortSignal;
}

export interface AnalysisEngine {
  evaluatePosition(req: EvaluateRequest): Promise<PositionEvaluation>;
  clearCache(): void;
  dispose(): void;
}

export type MoveClassification =
  | "brilliant"
  | "great"
  | "best"
  | "excellent"
  | "good"
  | "book"
  | "inaccuracy"
  | "mistake"
  | "miss"
  | "blunder";

export interface ClassificationMeta {
  id: MoveClassification;
  label: string;
  shortSymbol: string;
}

export interface ReviewedPly {
  ply: number;
  color: Color;
  san: string;
  from: Square;
  to: Square;
  fenBefore: string;
  fenAfter: string;
  classification: MoveClassification;
  accuracy: number;
  winBeforeWhite: number;
  winAfterWhite: number;
  evalBefore: PositionEvaluation;
  evalAfter: PositionEvaluation;
  bestMove: UciMove | null;
  bestMoveSan: string | null;
  openingName: string | null;
  comment: string;
}

export interface MatchReviewSummary {
  whiteAccuracy: number | null;
  blackAccuracy: number | null;
  counts: {
    w: Record<MoveClassification, number>;
    b: Record<MoveClassification, number>;
  };
  openingName: string | null;
}
