import type { Square } from "chess.js";

export interface BoardArrow {
  from: Square;
  to: Square;
}

export function squareBoardCoords(sq: Square, flipped: boolean): { col: number; row: number } {
  const file = sq.charCodeAt(0) - 97;
  const rank = Number(sq[1]);
  return {
    col: flipped ? 7 - file : file,
    row: flipped ? rank - 1 : 8 - rank,
  };
}

export function buildArrowPolygonPoints(
  from: Square,
  to: Square,
  flipped: boolean,
): string | null {
  if (from === to) return null;
  const a = squareBoardCoords(from, flipped);
  const b = squareBoardCoords(to, flipped);
  const x1 = a.col + 0.5;
  const y1 = a.row + 0.5;
  const x2 = b.col + 0.5;
  const y2 = b.row + 0.5;
  const dc = b.col - a.col;
  const dr = b.row - a.row;

  const shaftHalf = 0.085;
  const headHalf = 0.23;
  const headLen = 0.34;
  const startOffset = 0.16;

  // Knight L-shape arrow: 2 squares along the longer axis, then 90° turn for 1 square.
  if (
    (Math.abs(dc) === 1 && Math.abs(dr) === 2) ||
    (Math.abs(dc) === 2 && Math.abs(dr) === 1)
  ) {
    const horizFirst = Math.abs(dc) === 2;
    const cx = horizFirst ? x2 : x1;
    const cy = horizFirst ? y1 : y2;
    const u1x = horizFirst ? Math.sign(dc) : 0;
    const u1y = horizFirst ? 0 : Math.sign(dr);
    const u2x = horizFirst ? 0 : Math.sign(dc);
    const u2y = horizFirst ? Math.sign(dr) : 0;
    const p1x = -u1y;
    const p1y = u1x;
    const p2x = -u2y;
    const p2y = u2x;

    const sx = x1 + u1x * startOffset;
    const sy = y1 + u1y * startOffset;
    const bx = x2 - u2x * headLen;
    const by = y2 - u2y * headLen;

    const pts: [number, number][] = [
      [sx + p1x * shaftHalf, sy + p1y * shaftHalf],
      [cx + (p1x + p2x) * shaftHalf, cy + (p1y + p2y) * shaftHalf],
      [bx + p2x * shaftHalf, by + p2y * shaftHalf],
      [bx + p2x * headHalf, by + p2y * headHalf],
      [x2, y2],
      [bx - p2x * headHalf, by - p2y * headHalf],
      [bx - p2x * shaftHalf, by - p2y * shaftHalf],
      [cx - (p1x + p2x) * shaftHalf, cy - (p1y + p2y) * shaftHalf],
      [sx - p1x * shaftHalf, sy - p1y * shaftHalf],
    ];
    return pts.map(([x, y]) => `${x.toFixed(3)},${y.toFixed(3)}`).join(" ");
  }

  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 0.1) return null;

  const ux = dx / len;
  const uy = dy / len;
  const px = -uy;
  const py = ux;

  const sx = x1 + ux * startOffset;
  const sy = y1 + uy * startOffset;
  const bx = x2 - ux * headLen;
  const by = y2 - uy * headLen;

  const pts: [number, number][] = [
    [sx + px * shaftHalf, sy + py * shaftHalf],
    [bx + px * shaftHalf, by + py * shaftHalf],
    [bx + px * headHalf, by + py * headHalf],
    [x2, y2],
    [bx - px * headHalf, by - py * headHalf],
    [bx - px * shaftHalf, by - py * shaftHalf],
    [sx - px * shaftHalf, sy - py * shaftHalf],
  ];
  return pts.map(([x, y]) => `${x.toFixed(3)},${y.toFixed(3)}`).join(" ");
}
