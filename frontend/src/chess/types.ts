import type { Color, PieceSymbol, Square } from "chess.js";
import type { SoundCue } from "../audio/soundEvents";
import { DEFAULT_BOT_ELO, type BotDifficulty, type BotEngine } from "./bot/types";
import type { RoomConnectionStatus, RoomRole, RoomTransportFactory } from "./multiplayer/types";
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

export const DEFAULT_CONFIG: MatchConfig = {
  mode: "bot",
  sideChoice: "w",
  difficulty: { mode: "elo", elo: DEFAULT_BOT_ELO },
  coachMode: false,
  timeControl: UNTIMED_CONTROL,
};

export const INITIAL_ROOM_STATE: RoomState = {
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
