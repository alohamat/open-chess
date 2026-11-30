import type { Move, Square } from "chess.js";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { BADGE_VISUALS, CLASSIFICATION_META } from "../chess/review/classification";
import type { MoveClassification } from "../chess/review/types";
import type { BoardCell, PendingPromotion, PromotionPiece } from "../chess/useChessGame";
import { COLOR_NAME, PIECE_NAME } from "../chess/pieces";
import ClassificationBadge from "./ClassificationBadge";
import PieceIcon from "./PieceIcon";
import PromotionDialog from "./PromotionDialog";

interface BoardProps {
  rows: BoardCell[][];
  turn: "w" | "b";
  flipped: boolean;
  interactive: boolean;
  lastMove: Move | null;
  kingInCheck: Square | null;
  pending: PendingPromotion | null;
  legalTargets: (from: Square) => Move[];
  onMove: (from: Square, to: Square) => boolean;
  onPromote: (piece: PromotionPiece) => void;
  onCancelPromotion: () => void;
  onIllegalMove?: () => void;
  badgeOverlay?: { square: Square; classification: MoveClassification } | null;
  bestMoveArrow?: { from: Square; to: Square } | null;
  premoveColor?: "w" | "b" | null;
}

function squareBoardCoords(sq: Square, flipped: boolean): { col: number; row: number } {
  const file = sq.charCodeAt(0) - 97;
  const rank = Number(sq[1]);
  return {
    col: flipped ? 7 - file : file,
    row: flipped ? rank - 1 : 8 - rank,
  };
}

function buildArrowPolygonPoints(from: Square, to: Square, flipped: boolean): string | null {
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
  if ((Math.abs(dc) === 1 && Math.abs(dr) === 2) || (Math.abs(dc) === 2 && Math.abs(dr) === 1)) {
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

interface DragState {
  from: Square;
  startX: number;
  startY: number;
  x: number;
  y: number;
  moved: boolean;
  wasSelected: boolean;
  size: number;
}

const DRAG_THRESHOLD = 5;

function squareFromPoint(x: number, y: number): Square | null {
  const el = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-square]");
  return (el?.dataset.square as Square | undefined) ?? null;
}

export default function Board({
  rows,
  turn,
  flipped,
  interactive,
  lastMove,
  kingInCheck,
  pending,
  legalTargets,
  onMove,
  onPromote,
  onCancelPromotion,
  onIllegalMove,
  badgeOverlay,
  bestMoveArrow,
  premoveColor = null,
}: BoardProps) {
  const [selected, setSelected] = useState<Square | null>(null);
  const [premoveSelected, setPremoveSelected] = useState<Square | null>(null);
  const [premove, setPremove] = useState<{ from: Square; to: Square } | null>(null);
  const [focusSq, setFocusSq] = useState<Square>("e2");
  const [drag, setDrag] = useState<DragState | null>(null);
  const [rejected, setRejected] = useState<Square | null>(null);
  const [moveAnim, setMoveAnim] = useState<{
    offsets: Map<Square, { dx: number; dy: number }>;
    active: boolean;
  } | null>(null);
  const [markedSquares, setMarkedSquares] = useState<Set<Square>>(() => new Set());
  const [drawnArrows, setDrawnArrows] = useState<{ from: Square; to: Square }[]>([]);
  const [rightDrag, setRightDrag] = useState<{ from: Square; to: Square } | null>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const rightDragRef = useRef<{ from: Square; to: Square } | null>(null);
  const skipNextAnimationRef = useRef(false);
  const prevLastMoveRef = useRef<Move | null>(null);

  const targets = selected ? legalTargets(selected) : [];
  const targetMap = new Map(targets.map((m) => [m.to, m]));

  // Position changed (move, undo, reset): selection is stale.
  const positionKey = rows
    .map((r) => r.map((c) => (c.piece ? c.piece.color + c.piece.type : "-")).join(""))
    .join("/");
  const [seenKey, setSeenKey] = useState(positionKey);
  if (seenKey !== positionKey) {
    setSeenKey(positionKey);
    setSelected(null);
    setMarkedSquares(new Set());
    setDrawnArrows([]);
  }

  useEffect(() => {
    if (!rejected) return;
    const t = window.setTimeout(() => setRejected(null), 450);
    return () => window.clearTimeout(t);
  }, [rejected]);

  useLayoutEffect(() => {
    if (lastMove === prevLastMoveRef.current) return;
    prevLastMoveRef.current = lastMove;

    if (!lastMove) {
      setMoveAnim(null);
      return;
    }
    if (skipNextAnimationRef.current) {
      skipNextAnimationRef.current = false;
      setMoveAnim(null);
      return;
    }

    const offsets = new Map<Square, { dx: number; dy: number }>();
    const fromPos = squareBoardCoords(lastMove.from, flipped);
    const toPos = squareBoardCoords(lastMove.to, flipped);
    offsets.set(lastMove.to, {
      dx: (fromPos.col - toPos.col) * 100,
      dy: (fromPos.row - toPos.row) * 100,
    });

    if (lastMove.flags.includes("k") || lastMove.flags.includes("q")) {
      const rank = lastMove.color === "w" ? "1" : "8";
      const rookFrom = (lastMove.flags.includes("k") ? `h${rank}` : `a${rank}`) as Square;
      const rookTo = (lastMove.flags.includes("k") ? `f${rank}` : `d${rank}`) as Square;
      const rFrom = squareBoardCoords(rookFrom, flipped);
      const rTo = squareBoardCoords(rookTo, flipped);
      offsets.set(rookTo, {
        dx: (rFrom.col - rTo.col) * 100,
        dy: (rFrom.row - rTo.row) * 100,
      });
    }

    setMoveAnim({ offsets, active: false });

    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        setMoveAnim((prev) => (prev ? { ...prev, active: true } : null));
      });
    });
    const timer = window.setTimeout(() => {
      setMoveAnim(null);
    }, 200);

    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
      window.clearTimeout(timer);
    };
  }, [lastMove, flipped]);

  const cellAt = useCallback(
    (sq: Square) => {
      const file = sq.charCodeAt(0) - 97;
      const rank = 8 - Number(sq[1]);
      return rows[rank][file];
    },
    [rows],
  );

  useEffect(() => {
    if (!premove || !interactive || pending) return;
    const piece = cellAt(premove.from).piece;
    if (!piece || piece.color !== turn) return;
    const { from, to } = premove;
    setPremove(null);
    setPremoveSelected(null);
    onMove(from, to);
  }, [premove, interactive, pending, turn, cellAt, onMove]);

  const attempt = useCallback(
    (from: Square, to: Square) => {
      const ok = onMove(from, to);
      if (!ok) {
        setRejected(to);
        onIllegalMove?.();
      }
      return ok;
    },
    [onIllegalMove, onMove],
  );

  const press = (sq: Square, wasSelected: boolean) => {
    if (selected && selected !== sq && targetMap.has(sq)) {
      attempt(selected, sq);
      return;
    }
    const piece = cellAt(sq).piece;
    if (piece && piece.color === turn) {
      setSelected(wasSelected ? null : sq);
    } else {
      if (selected && !targetMap.has(sq)) {
        setRejected(sq);
        onIllegalMove?.();
      }
      setSelected(null);
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (pending) return;
    const btn = (e.target as HTMLElement).closest<HTMLElement>("[data-square]");
    if (!btn) return;
    const sq = btn.dataset.square as Square;

    if (e.button === 2) {
      if (premove || premoveSelected) {
        setPremove(null);
        setPremoveSelected(null);
      }
      const next = { from: sq, to: sq };
      rightDragRef.current = next;
      setRightDrag(next);
      return;
    }

    if (e.button !== 0) return;

    const piece = cellAt(sq).piece;
    const isLegalTarget = selected && selected !== sq && targetMap.has(sq);
    if (!piece && !isLegalTarget) {
      setMarkedSquares((prev) => (prev.size > 0 ? new Set() : prev));
      setDrawnArrows((prev) => (prev.length > 0 ? [] : prev));
    }

    const isPremovePiece = !!premoveColor && !!piece && piece.color === premoveColor;
    if (premoveColor && !isLegalTarget && !(interactive && !!piece && piece.color === turn)) {
      if (isPremovePiece) {
        const rect = btn.getBoundingClientRect();
        const next: DragState = {
          from: sq,
          startX: e.clientX,
          startY: e.clientY,
          x: e.clientX,
          y: e.clientY,
          moved: false,
          wasSelected: premoveSelected === sq,
          size: rect.width,
        };
        dragRef.current = next;
        setDrag(next);
        setPremoveSelected(sq);
        return;
      }
      if (premoveSelected && premoveSelected !== sq) {
        setPremove({ from: premoveSelected, to: sq });
        setPremoveSelected(null);
        return;
      }
      setPremove(null);
      setPremoveSelected(null);
      return;
    }

    if (!interactive) return;
    setFocusSq(sq);
    const own = !!piece && piece.color === turn;
    if (isLegalTarget) {
      attempt(selected, sq);
      e.preventDefault();
      return;
    }
    if (!own) {
      press(sq, false);
      return;
    }
    const rect = btn.getBoundingClientRect();
    const next: DragState = {
      from: sq,
      startX: e.clientX,
      startY: e.clientY,
      x: e.clientX,
      y: e.clientY,
      moved: false,
      wasSelected: selected === sq,
      size: rect.width,
    };
    dragRef.current = next;
    setDrag(next);
    setSelected(sq);
  };

  useEffect(() => {
    if (!drag) return;
    const onMoveEvt = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const moved =
        d.moved || Math.hypot(e.clientX - d.startX, e.clientY - d.startY) > DRAG_THRESHOLD;
      const next = { ...d, x: e.clientX, y: e.clientY, moved };
      dragRef.current = next;
      setDrag(next);
    };
    const finish = (e: PointerEvent) => {
      const d = dragRef.current;
      dragRef.current = null;
      setDrag(null);
      if (!d) return;
      if (!d.moved) {
        if (d.wasSelected) setSelected(null);
        return;
      }
      const to = squareFromPoint(e.clientX, e.clientY);
      if (to && to !== d.from) {
        const draggedPiece = cellAt(d.from).piece;
        if (premoveColor && draggedPiece?.color === premoveColor && (!interactive || draggedPiece.color !== turn)) {
          setPremove({ from: d.from, to });
          setPremoveSelected(null);
          return;
        }
        skipNextAnimationRef.current = true;
        if (!attempt(d.from, to)) {
          skipNextAnimationRef.current = false;
        }
      }
    };
    const cancel = () => {
      dragRef.current = null;
      setDrag(null);
    };
    window.addEventListener("pointermove", onMoveEvt);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", cancel);
    return () => {
      window.removeEventListener("pointermove", onMoveEvt);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", cancel);
    };
  }, [drag !== null, attempt]); // eslint-disable-line

  useEffect(() => {
    if (!rightDrag) return;
    const onMoveEvt = (e: PointerEvent) => {
      const rd = rightDragRef.current;
      if (!rd) return;
      const sq = squareFromPoint(e.clientX, e.clientY);
      if (sq && sq !== rd.to) {
        const next = { from: rd.from, to: sq };
        rightDragRef.current = next;
        setRightDrag(next);
      }
    };
    const finish = (e: PointerEvent) => {
      const rd = rightDragRef.current;
      rightDragRef.current = null;
      setRightDrag(null);
      if (!rd) return;
      const to = squareFromPoint(e.clientX, e.clientY) ?? rd.to;
      if (to === rd.from) {
        setMarkedSquares((prev) => {
          const next = new Set(prev);
          if (next.has(rd.from)) next.delete(rd.from);
          else next.add(rd.from);
          return next;
        });
      } else {
        setDrawnArrows((prev) => {
          const idx = prev.findIndex((a) => a.from === rd.from && a.to === to);
          if (idx >= 0) {
            return [...prev.slice(0, idx), ...prev.slice(idx + 1)];
          }
          return [...prev, { from: rd.from, to }];
        });
      }
    };
    const cancel = () => {
      rightDragRef.current = null;
      setRightDrag(null);
    };
    window.addEventListener("pointermove", onMoveEvt);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", cancel);
    return () => {
      window.removeEventListener("pointermove", onMoveEvt);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", cancel);
    };
  }, [rightDrag !== null]); // eslint-disable-line

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const deltas: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, 1],
      ArrowDown: [0, -1],
    };
    if (e.key === "Escape") {
      setSelected(null);
      return;
    }
    const delta = deltas[e.key];
    if (!delta) return;
    e.preventDefault();
    const sign = flipped ? -1 : 1;
    const file = Math.min(7, Math.max(0, focusSq.charCodeAt(0) - 97 + delta[0] * sign));
    const rank = Math.min(8, Math.max(1, Number(focusSq[1]) + delta[1] * sign));
    const next = `${"abcdefgh"[file]}${rank}` as Square;
    setFocusSq(next);
    boardRef.current?.querySelector<HTMLElement>(`[data-square="${next}"]`)?.focus();
  };

  const rankOrder = flipped ? [...rows].reverse() : rows;
  const dragPiece = drag?.moved ? cellAt(drag.from).piece : null;
  const arrowPoints = bestMoveArrow
    ? buildArrowPolygonPoints(bestMoveArrow.from, bestMoveArrow.to, flipped)
    : null;
  const badgePos = badgeOverlay ? squareBoardCoords(badgeOverlay.square, flipped) : null;
  const badgeVisual = badgeOverlay ? BADGE_VISUALS[badgeOverlay.classification] : null;
  const badgeMeta = badgeOverlay ? CLASSIFICATION_META[badgeOverlay.classification] : null;

  return (
    <div className="relative aspect-square w-full">
      <div
        ref={boardRef}
        role="grid"
        aria-label="Tabuleiro de xadrez"
        className="board relative grid h-full w-full grid-cols-8 overflow-hidden rounded-sm border-4 border-line shadow-[0_6px_0_0_rgba(43,33,24,0.25)] select-none"
        onPointerDown={handlePointerDown}
        onContextMenu={(e) => e.preventDefault()}
        onKeyDown={handleKeyDown}
      >
        {rankOrder.map((row, ri) => {
          const cells = flipped ? [...row].reverse() : row;
          return (
            <div role="row" key={ri} className="contents">
              {cells.map((cell, ci) => {
                const sq = cell.square;
                const fileIdx = sq.charCodeAt(0) - 97;
                const rankNum = Number(sq[1]);
                const isDark = (fileIdx + rankNum) % 2 === 0;
                const isSelected = selected === sq;
                const target = targetMap.get(sq);
                const isCapture = !!target && (!!cell.piece || target.flags.includes("e"));
                const isLast = lastMove?.from === sq || lastMove?.to === sq;
                const hasBadgeTint = badgeOverlay?.square === sq && badgeVisual !== null;
                const isCheck = kingInCheck === sq;
                const isRejected = rejected === sq;
                const isDragSource = drag?.moved && drag.from === sq;
                const ownPiece = !!cell.piece && cell.piece.color === turn && interactive;
                const label = [
                  sq,
                  cell.piece
                    ? `${PIECE_NAME[cell.piece.type]} ${COLOR_NAME[cell.piece.color]}`
                    : "vazio",
                  isSelected ? "selecionada" : "",
                  target ? (isCapture ? "captura possível" : "destino possível") : "",
                  isCheck ? "rei em xeque" : "",
                ]
                  .filter(Boolean)
                  .join(", ");
                const showFile = ri === 7;
                const showRank = ci === 0;

                return (
                  <div role="gridcell" key={sq} className="contents">
                    <button
                      type="button"
                      data-square={sq}
                      aria-label={label}
                      aria-pressed={isSelected}
                      tabIndex={focusSq === sq ? 0 : -1}
                      disabled={!interactive}
                      onFocus={() => setFocusSq(sq)}
                      onClick={(e) => {
                        if (e.detail === 0 && interactive && !pending) press(sq, isSelected);
                      }}
                      style={ownPiece ? { touchAction: "none" } : undefined}
                      className={[
                        "relative flex aspect-square min-w-0 items-center justify-center p-0 focus-visible:z-10 focus-visible:outline-offset-[-4px]",
                        isDark ? "bg-sq-dark" : "bg-sq-light",
                        ownPiece && !drag?.moved ? "cursor-grab" : "",
                        isRejected ? "animate-[reject_0.45s_ease-in-out]" : "",
                      ].join(" ")}
                    >
                      {hasBadgeTint ? (
                        <span
                          aria-hidden
                          style={{ backgroundColor: badgeVisual.squareTint }}
                          className="absolute inset-0"
                        />
                      ) : (
                        isLast && <span aria-hidden className="absolute inset-0 bg-[#e8c13a]/55" />
                      )}
                      {isCheck && (
                        <span
                          aria-hidden
                          className="absolute inset-0 bg-[radial-gradient(circle,#c8321f_0%,#c8321f99_45%,transparent_72%)]"
                        />
                      )}
                      {isSelected && (
                        <span
                          aria-hidden
                          className="absolute inset-0 bg-[#3f7d4a]/55 ring-4 ring-inset ring-[#1f4d2b]"
                        />
                      )}
                      {(premove?.from === sq || premove?.to === sq) && (
                        <span
                          aria-hidden
                          data-testid={`premove-square-${sq}`}
                          className="absolute inset-0 bg-[#d94136]/55 ring-2 ring-inset ring-[#991b1b]"
                        />
                      )}
                      {premoveSelected === sq && premove?.from !== sq && (
                        <span
                          aria-hidden
                          className="absolute inset-0 bg-[#d94136]/35 ring-2 ring-inset ring-[#991b1b]"
                        />
                      )}
                      {markedSquares.has(sq) && (
                        <span
                          aria-hidden
                          data-testid={`marked-square-${sq}`}
                          className="absolute inset-0 bg-[#e04838]/65"
                        />
                      )}
                      {target && !isCapture && (
                        <span
                          aria-hidden
                          className="absolute h-[28%] w-[28%] rounded-full bg-black/40"
                        />
                      )}
                      {target && isCapture && (
                        <span
                          aria-hidden
                          className="absolute inset-[3%] rounded-full border-[5px] border-black/45"
                        />
                      )}
                      {showRank && (
                        <span
                          aria-hidden
                          className={`absolute top-0.5 left-1 text-[clamp(0.55rem,2.4cqw,0.8rem)] leading-none font-bold ${isDark ? "text-sq-light" : "text-coord"}`}
                        >
                          {rankNum}
                        </span>
                      )}
                      {showFile && (
                        <span
                          aria-hidden
                          className={`absolute right-1 bottom-0.5 text-[clamp(0.55rem,2.4cqw,0.8rem)] leading-none font-bold ${isDark ? "text-sq-light" : "text-coord"}`}
                        >
                          {sq[0]}
                        </span>
                      )}
                      {cell.piece && (() => {
                        const animOffset = moveAnim?.offsets.get(sq);
                        return (
                          <span
                            aria-hidden
                            style={
                              animOffset
                                ? {
                                    transform: moveAnim?.active
                                      ? "translate3d(0, 0, 0)"
                                      : `translate3d(${animOffset.dx}%, ${animOffset.dy}%, 0)`,
                                    transition: moveAnim?.active
                                      ? "transform 180ms cubic-bezier(0.22, 1, 0.36, 1)"
                                      : "none",
                                    willChange: "transform",
                                  }
                                : undefined
                            }
                            className={`piece relative flex size-[86%] items-center justify-center ${cell.piece.color === "w" ? "piece-w" : "piece-b"} ${isDragSource ? "opacity-30" : ""} ${animOffset ? "z-20" : ""}`}
                          >
                            <PieceIcon type={cell.piece.type} color={cell.piece.color} />
                          </span>
                        );
                      })()}
                    </button>
                  </div>
                );
              })}
            </div>
          );
        })}

        {(drawnArrows.length > 0 || (rightDrag && rightDrag.from !== rightDrag.to)) && (
          <svg
            viewBox="0 0 8 8"
            aria-hidden="true"
            focusable="false"
            data-testid="drawn-arrows"
            className="pointer-events-none absolute inset-0 z-20 h-full w-full"
          >
            {drawnArrows.map((arrow) => {
              const pts = buildArrowPolygonPoints(arrow.from, arrow.to, flipped);
              if (!pts) return null;
              return (
                <polygon
                  key={`${arrow.from}-${arrow.to}`}
                  points={pts}
                  fill="#f59e0b"
                  fillOpacity="0.82"
                  stroke="#451a03"
                  strokeWidth="0.035"
                  strokeLinejoin="round"
                />
              );
            })}
            {rightDrag && rightDrag.from !== rightDrag.to && (() => {
              const pts = buildArrowPolygonPoints(rightDrag.from, rightDrag.to, flipped);
              if (!pts) return null;
              return (
                <polygon
                  points={pts}
                  fill="#f59e0b"
                  fillOpacity="0.55"
                  stroke="#451a03"
                  strokeWidth="0.035"
                  strokeLinejoin="round"
                />
              );
            })()}
          </svg>
        )}

        {arrowPoints && bestMoveArrow && (
          <svg
            viewBox="0 0 8 8"
            aria-hidden="true"
            focusable="false"
            data-testid="best-move-arrow"
            data-from={bestMoveArrow.from}
            data-to={bestMoveArrow.to}
            className="pointer-events-none absolute inset-0 z-20 h-full w-full"
          >
            <polygon
              points={arrowPoints}
              fill="#2ea043"
              fillOpacity="0.9"
              stroke="#14291a"
              strokeWidth="0.045"
              strokeLinejoin="round"
            />
          </svg>
        )}
      </div>

      {badgeOverlay && badgePos && badgeVisual && badgeMeta && (
        <div
          key={`${badgeOverlay.square}:${badgeOverlay.classification}`}
          style={{
            left: `${badgePos.col * 12.5}%`,
            top: `${badgePos.row * 12.5}%`,
            width: "12.5%",
            height: "12.5%",
          }}
          className="pointer-events-none absolute z-30"
        >
          <div
            className={`absolute flex h-full w-full items-start justify-end ${
              badgePos.row === 0 ? "-top-[6%]" : "-top-[14%]"
            } ${badgePos.col === 7 ? "-right-[6%]" : "-right-[14%]"}`}
          >
            <ClassificationBadge
              classification={badgeOverlay.classification}
              size="board"
              square={badgeOverlay.square}
              testId="board-move-badge"
            />
          </div>

          <span
            aria-hidden="true"
            style={{ backgroundColor: badgeVisual.bg, color: badgeVisual.fg }}
            className={`absolute z-30 rounded-full border-[1.5px] border-[#1a120a] px-1.5 py-0.5 text-[9.5px] leading-none font-extrabold whitespace-nowrap shadow-[0_0_0_1.5px_#fffaf0,0_2px_6px_rgba(0,0,0,0.45)] animate-[badge-pop_0.28s_cubic-bezier(0.22,1,0.36,1)] sm:text-[11px] ${
              badgePos.row === 7 ? "bottom-[3%]" : "-bottom-[11%]"
            } ${
              badgePos.col === 0
                ? "left-0"
                : badgePos.col === 7
                  ? "right-0"
                  : "left-1/2 -translate-x-1/2"
            }`}
          >
            {badgeMeta.label}
          </span>
        </div>
      )}

      {drag && dragPiece && (
        <span
          aria-hidden
          className={`piece ${dragPiece.color === "w" ? "piece-w" : "piece-b"} pointer-events-none fixed z-50 flex items-center justify-center`}
          style={{
            left: drag.x - drag.size / 2,
            top: drag.y - drag.size / 2,
            width: drag.size,
            height: drag.size,
            cursor: "grabbing",
          }}
        >
          <PieceIcon type={dragPiece.type} color={dragPiece.color} className="size-[86%]" />
        </span>
      )}

      {pending && (
        <PromotionDialog color={turn} onChoose={onPromote} onCancel={onCancelPromotion} />
      )}
    </div>
  );
}
