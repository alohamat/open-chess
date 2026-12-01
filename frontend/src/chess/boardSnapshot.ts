import { Chess, type Color, type Square } from "chess.js";
import type { BoardCell } from "./useChessGame";

export interface BoardSnapshot {
  rows: BoardCell[][];
  turn: Color;
  kingInCheck: Square | null;
}

export function boardSnapshotAtFen(fen: string): BoardSnapshot {
  const g = new Chess(fen);
  const rows: BoardCell[][] = g.board().map((rank, r) =>
    rank.map((cell, f) => ({
      square: `${"abcdefgh"[f]}${8 - r}` as Square,
      piece: cell ? { type: cell.type, color: cell.color } : null,
    })),
  );
  let kingInCheck: Square | null = null;
  if (g.inCheck()) {
    for (const row of rows) {
      for (const c of row) {
        if (c.piece?.type === "k" && c.piece.color === g.turn()) {
          kingInCheck = c.square;
        }
      }
    }
  }
  return { rows, turn: g.turn(), kingInCheck };
}
