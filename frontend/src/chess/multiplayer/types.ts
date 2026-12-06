import type { Color, Square } from "chess.js";
import type { TimeControl } from "../timeControl";
import type { PromotionPiece } from "../types";

export type RoomRole = "host" | "guest";

export type RoomConnectionStatus =
  | "idle"
  | "creating"
  | "waiting"
  | "joining"
  | "connected"
  | "disconnected"
  | "error";

export type RoomMessage =
  | { type: "hello"; role: RoomRole }
  | {
      type: "match-init";
      hostColor: Color;
      timeControl: TimeControl;
      fen: string;
      whiteMs: number;
      blackMs: number;
      turn: Color;
    }
  | {
      type: "state-sync";
      hostColor: Color;
      timeControl: TimeControl;
      fen: string;
      pgn?: string;
      whiteMs: number;
      blackMs: number;
      turn: Color;
    }
  | {
      type: "move";
      from: Square;
      to: Square;
      promotion?: PromotionPiece;
      whiteMs: number;
      blackMs: number;
    }
  | { type: "resign"; color: Color }
  | { type: "draw-offer"; from: Color }
  | { type: "draw-response"; accepted: boolean }
  | { type: "timeout"; winner: Color }
  | { type: "rematch-request" }
  | { type: "rematch-accept"; hostColor: Color; timeControl: TimeControl }
  | { type: "leave" };

export interface RoomTransportState {
  status: RoomConnectionStatus;
  error?: string;
}

export interface RoomTransport {
  readonly code: string;
  readonly role: RoomRole;
  send(message: RoomMessage): void;
  onMessage(handler: (message: RoomMessage) => void): () => void;
  onStateChange(handler: (state: RoomTransportState) => void): () => void;
  reconnect?(): void;
  close(): void;
}

export type RoomTransportFactory = (params: {
  role: RoomRole;
  code: string;
}) => RoomTransport;

const ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const ROOM_CODE_LENGTH = 6;

export function generateRoomCode(): string {
  const cryptoObj = globalThis.crypto;
  if (!cryptoObj || typeof cryptoObj.getRandomValues !== "function") {
    throw new Error("Gerador criptográfico indisponível (crypto.getRandomValues).");
  }

  const alphabetLength = ROOM_CODE_ALPHABET.length;
  const maxUnbiasedByte = Math.floor(256 / alphabetLength) * alphabetLength;
  const bytes = new Uint8Array(ROOM_CODE_LENGTH);
  let code = "";

  while (code.length < ROOM_CODE_LENGTH) {
    cryptoObj.getRandomValues(bytes);
    for (let i = 0; i < bytes.length && code.length < ROOM_CODE_LENGTH; i++) {
      const value = bytes[i];
      if (value < maxUnbiasedByte) {
        code += ROOM_CODE_ALPHABET[value % alphabetLength];
      }
    }
  }

  return code;
}

export function extractRoomCode(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  let candidate = trimmed;
  try {
    const parsed = new URL(trimmed);
    const param = parsed.searchParams.get("room");
    if (param) {
      candidate = param;
    }
  } catch {
    const match = trimmed.match(/[?&]room=([A-Za-z0-9_-]+)/i);
    if (match?.[1]) {
      candidate = match[1];
    }
  }

  const normalized = candidate.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (normalized.length < 4 || normalized.length > 16) return null;
  return normalized;
}

export function buildRoomInviteUrl(code: string): string {
  if (typeof window === "undefined") return `?room=${encodeURIComponent(code)}`;
  const url = new URL(window.location.href);
  url.pathname = "/";
  url.search = `?room=${encodeURIComponent(code)}`;
  url.hash = "";
  return url.toString();
}
