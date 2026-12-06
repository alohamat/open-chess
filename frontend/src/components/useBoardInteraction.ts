import type { Move, Square } from "chess.js";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import type { BoardCell, PendingPromotion } from "../chess/types";
import { squareBoardCoords, type BoardArrow } from "./boardArrows";

export interface DragState {
  from: Square;
  startX: number;
  startY: number;
  x: number;
  y: number;
  moved: boolean;
  wasSelected: boolean;
  size: number;
}

export interface MoveAnimationState {
  offsets: Map<Square, { dx: number; dy: number }>;
  active: boolean;
}

const DRAG_THRESHOLD = 5;

function squareFromPoint(x: number, y: number): Square | null {
  const el = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-square]");
  return (el?.dataset.square as Square | undefined) ?? null;
}

export interface UseBoardInteractionOptions {
  rows: BoardCell[][];
  turn: "w" | "b";
  flipped: boolean;
  interactive: boolean;
  lastMove: Move | null;
  pending: PendingPromotion | null;
  legalTargets: (from: Square) => Move[];
  onMove: (from: Square, to: Square) => boolean;
  onIllegalMove?: () => void;
  premoveColor: "w" | "b" | null;
  boardRef: RefObject<HTMLDivElement | null>;
}

export function useBoardInteraction({
  rows,
  turn,
  flipped,
  interactive,
  lastMove,
  pending,
  legalTargets,
  onMove,
  onIllegalMove,
  premoveColor,
  boardRef,
}: UseBoardInteractionOptions) {
  const [selected, setSelected] = useState<Square | null>(null);
  const [premoveSelected, setPremoveSelected] = useState<Square | null>(null);
  const [premove, setPremove] = useState<BoardArrow | null>(null);
  const [focusSq, setFocusSq] = useState<Square>("e2");
  const [drag, setDrag] = useState<DragState | null>(null);
  const [rejected, setRejected] = useState<Square | null>(null);
  const [moveAnim, setMoveAnim] = useState<MoveAnimationState | null>(null);
  const [seenLastMove, setSeenLastMove] = useState<Move | null>(lastMove);
  const [skipNextAnim, setSkipNextAnim] = useState(false);
  const [markedSquares, setMarkedSquares] = useState<Set<Square>>(() => new Set());
  const [drawnArrows, setDrawnArrows] = useState<BoardArrow[]>([]);
  const [rightDrag, setRightDrag] = useState<BoardArrow | null>(null);

  const dragRef = useRef<DragState | null>(null);
  const rightDragRef = useRef<BoardArrow | null>(null);

  const targets = selected ? legalTargets(selected) : [];
  const targetMap = new Map(targets.map((m) => [m.to, m]));

  // Position changed (move, undo, reset): selection and board annotations are stale.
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

  if (seenLastMove !== lastMove) {
    setSeenLastMove(lastMove);
    if (!lastMove || skipNextAnim) {
      if (skipNextAnim) {
        setSkipNextAnim(false);
      }
      setMoveAnim(null);
    } else {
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
    }
  }

  useEffect(() => {
    if (!moveAnim || moveAnim.active) return;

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
  }, [moveAnim]);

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
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      setPremove(null);
      setPremoveSelected(null);
      onMove(from, to);
    });
    return () => {
      cancelled = true;
    };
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

  const dragActive = drag !== null;
  const dragContextRef = useRef({ cellAt, premoveColor, interactive, turn });
  useEffect(() => {
    dragContextRef.current = { cellAt, premoveColor, interactive, turn };
  });

  useEffect(() => {
    if (!dragActive) return;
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
        const ctx = dragContextRef.current;
        const draggedPiece = ctx.cellAt(d.from).piece;
        if (
          ctx.premoveColor &&
          draggedPiece?.color === ctx.premoveColor &&
          (!ctx.interactive || draggedPiece.color !== ctx.turn)
        ) {
          setPremove({ from: d.from, to });
          setPremoveSelected(null);
          return;
        }
        if (attempt(d.from, to)) {
          setSkipNextAnim(true);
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
  }, [dragActive, attempt]);

  const rightDragActive = rightDrag !== null;
  useEffect(() => {
    if (!rightDragActive) return;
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
  }, [rightDragActive]);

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

  const dragPiece = drag?.moved ? cellAt(drag.from).piece : null;

  return {
    selected,
    premoveSelected,
    premove,
    focusSq,
    setFocusSq,
    drag,
    dragPiece,
    rejected,
    moveAnim,
    markedSquares,
    drawnArrows,
    rightDrag,
    targetMap,
    press,
    handlePointerDown,
    handleKeyDown,
  };
}
