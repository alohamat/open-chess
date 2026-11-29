import type { Color, PieceSymbol } from "chess.js";

const GLYPH: Record<PieceSymbol, string> = {
  k: "\u265A",
  q: "\u265B",
  r: "\u265C",
  b: "\u265D",
  n: "\u265E",
  p: "\u265F",
};

export const PIECE_NAME: Record<PieceSymbol, string> = {
  k: "rei",
  q: "dama",
  r: "torre",
  b: "bispo",
  n: "cavalo",
  p: "peão",
};

export const COLOR_NAME: Record<Color, string> = { w: "brancas", b: "pretas" };

/** Text variation selector keeps the glyph from turning into an emoji. */
export function glyph(type: PieceSymbol): string {
  return GLYPH[type] + "\uFE0E";
}
