import { Chess, type Color, type Move, type PieceSymbol, type Square } from "chess.js";
import { useCallback, useMemo, useState } from "react";

export type PromotionPiece = "q" | "r" | "b" | "n";

export interface PendingPromotion {
  from: Square;
  to: Square;
}

export type GameStatus =
  | { kind: "playing"; turn: Color; check: boolean }
  | { kind: "checkmate"; winner: Color }
  | { kind: "draw"; reason: string };

export interface BoardCell {
  square: Square;
  piece: { type: PieceSymbol; color: Color } | null;
}

function describeDraw(game: Chess): string {
  if (game.isStalemate()) return "Afogamento";
  if (game.isThreefoldRepetition()) return "Repetição tripla";
  if (game.isInsufficientMaterial()) return "Material insuficiente";
  return "Regra dos 50 lances";
}

export function useChessGame() {
  const [game] = useState(() => new Chess());
  const [version, setVersion] = useState(0);
  const [pending, setPending] = useState<PendingPromotion | null>(null);

  const sync = useCallback(() => setVersion((v) => v + 1), []);

  const snapshot = useMemo(() => {
    void version;
    const g = game;
    const rows: BoardCell[][] = g.board().map((rank, r) =>
      rank.map((cell, f) => ({
        square: `${"abcdefgh"[f]}${8 - r}` as Square,
        piece: cell ? { type: cell.type, color: cell.color } : null,
      })),
    );
    const history = g.history({ verbose: true });
    const status: GameStatus = g.isCheckmate()
      ? { kind: "checkmate", winner: g.turn() === "w" ? "b" : "w" }
      : g.isDraw()
        ? { kind: "draw", reason: describeDraw(g) }
        : { kind: "playing", turn: g.turn(), check: g.inCheck() };
    let kingInCheck: Square | null = null;
    if (g.inCheck()) {
      for (const row of rows) {
        for (const c of row) {
          if (c.piece?.type === "k" && c.piece.color === g.turn()) kingInCheck = c.square;
        }
      }
    }
    return {
      rows,
      history,
      status,
      turn: g.turn(),
      kingInCheck,
      lastMove: history.length > 0 ? history[history.length - 1] : null,
    };
  }, [game, version]);

  const legalTargets = useCallback(
    (from: Square): Move[] => game.moves({ square: from, verbose: true }),
    [game],
  );

  /** Returns true when the move was applied or is waiting for a promotion choice. */
  const tryMove = useCallback(
    (from: Square, to: Square): boolean => {
      const candidates = game
        .moves({ square: from, verbose: true })
        .filter((m) => m.to === to);
      if (candidates.length === 0) return false;
      if (candidates.some((m) => m.promotion)) {
        setPending({ from, to });
        return true;
      }
      game.move({ from, to });
      sync();
      return true;
    },
    [game, sync],
  );

  const confirmPromotion = useCallback(
    (piece: PromotionPiece) => {
      if (!pending) return;
      game.move({ from: pending.from, to: pending.to, promotion: piece });
      setPending(null);
      sync();
    },
    [game, pending, sync],
  );

  const cancelPromotion = useCallback(() => setPending(null), []);

  const undo = useCallback(() => {
    game.undo();
    setPending(null);
    sync();
  }, [game, sync]);

  const reset = useCallback(() => {
    game.reset();
    setPending(null);
    sync();
  }, [game, sync]);

  return {
    game,
    ...snapshot,
    pending,
    legalTargets,
    tryMove,
    confirmPromotion,
    cancelPromotion,
    undo,
    reset,
  };
}



