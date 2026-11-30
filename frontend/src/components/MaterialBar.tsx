import type { PieceSymbol } from "chess.js";
import { COLOR_NAME } from "../chess/pieces";
import type { BoardCell } from "../chess/useChessGame";
import PieceIcon from "./PieceIcon";

const STARTING_COUNTS: Record<Exclude<PieceSymbol, "k">, number> = {
  q: 1,
  r: 2,
  b: 2,
  n: 2,
  p: 8,
};

const PIECE_VALUE: Record<Exclude<PieceSymbol, "k">, number> = {
  q: 9,
  r: 5,
  b: 3,
  n: 3,
  p: 1,
};

const ORDER: Exclude<PieceSymbol, "k">[] = ["q", "r", "b", "n", "p"];

interface MaterialBarProps {
  rows: BoardCell[][];
  color: "w" | "b";
}

export default function MaterialBar({ rows, color }: MaterialBarProps) {
  const counts: Record<"w" | "b", Record<Exclude<PieceSymbol, "k">, number>> = {
    w: { q: 0, r: 0, b: 0, n: 0, p: 0 },
    b: { q: 0, r: 0, b: 0, n: 0, p: 0 },
  };

  for (const row of rows) {
    for (const cell of row) {
      if (cell.piece && cell.piece.type !== "k") {
        counts[cell.piece.color][cell.piece.type]++;
      }
    }
  }

  const opponent: "w" | "b" = color === "w" ? "b" : "w";
  const captured: Exclude<PieceSymbol, "k">[] = [];
  for (const type of ORDER) {
    const missing = Math.max(0, STARTING_COUNTS[type] - counts[opponent][type]);
    for (let i = 0; i < missing; i++) {
      captured.push(type);
    }
  }

  let ownPoints = 0;
  let oppPoints = 0;
  for (const type of ORDER) {
    ownPoints += counts[color][type] * PIECE_VALUE[type];
    oppPoints += counts[opponent][type] * PIECE_VALUE[type];
  }
  const advantage = ownPoints - oppPoints;

  return (
    <div
      data-testid={`material-bar-${color}`}
      className="flex min-h-7 items-center justify-between gap-2 px-1 py-0.5 text-sm"
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <span
          aria-hidden
          className={`inline-block size-3 shrink-0 rounded-full border border-line ${
            color === "w" ? "bg-[#fffaf0]" : "bg-[#2b2118]"
          }`}
        />
        <span className="font-display text-xs font-bold text-ink-soft sm:text-sm">
          {COLOR_NAME[color]}
        </span>
        {captured.length > 0 && (
          <span
            aria-label={`Peças capturadas pelas ${COLOR_NAME[color]}: ${captured.length}`}
            className="flex flex-wrap items-center leading-none"
          >
            {captured.map((type, idx) => (
              <span
                key={`${type}-${idx}`}
                aria-hidden
                className={`piece -ml-0.5 inline-flex size-5 items-center justify-center ${
                  opponent === "w" ? "piece-w" : "piece-b"
                }`}
              >
                <PieceIcon type={type} color={opponent} />
              </span>
            ))}
          </span>
        )}
      </div>
      {advantage > 0 && (
        <span
          data-testid={`material-adv-${color}`}
          className="shrink-0 rounded-sm border border-line bg-surface px-1.5 py-0.5 font-mono text-xs font-bold text-ink"
        >
          +{advantage}
        </span>
      )}
    </div>
  );
}
