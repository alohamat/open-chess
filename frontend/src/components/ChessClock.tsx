import type { Color } from "chess.js";
import { memo } from "react";
import { COLOR_NAME } from "../chess/pieces";
import { formatClockMs } from "../chess/timeControl";

interface ChessClockProps {
  color: Color;
  remainingMs: number;
  active: boolean;
  label?: string;
}

const ChessClock = memo(function ChessClock({
  color,
  remainingMs,
  active,
  label,
}: ChessClockProps) {
  const lowTime = active && remainingMs > 0 && remainingMs <= 20_000;
  const flagged = remainingMs <= 0;
  const formatted = formatClockMs(remainingMs);
  const displayLabel = label ?? COLOR_NAME[color];

  return (
    <div
      aria-label={`Relógio ${displayLabel}: ${formatted}`}
      data-active={active ? "true" : "false"}
      className={`flex items-center justify-between gap-2 rounded-sm border-2 px-3 py-1 font-mono text-sm font-bold tabular-nums ${
        flagged
          ? "border-line bg-accent text-accent-ink"
          : active
            ? lowTime
              ? "border-accent bg-accent text-accent-ink"
              : "border-line bg-surface-strong text-ink"
            : "border-line bg-paper text-ink-soft"
      }`}
    >
      <span className="font-sans text-xs font-semibold">{displayLabel}</span>
      <span className="text-base">{formatted}</span>
    </div>
  );
});

export default ChessClock;
