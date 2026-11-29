import {
  evalToWinPercentWhite,
  formatEvaluationScore,
} from "../chess/review/classification";
import type { PositionEvaluation } from "../chess/review/types";

export interface EvaluationBarProps {
  evaluation: PositionEvaluation | null;
  flipped: boolean;
  orientation: "horizontal" | "vertical";
}

export default function EvaluationBar({
  evaluation,
  flipped,
  orientation,
}: EvaluationBarProps) {
  const rawWhite = evaluation ? evalToWinPercentWhite(evaluation) : 50;
  const whitePct =
    evaluation?.terminal === "checkmate"
      ? rawWhite
      : Math.max(5, Math.min(95, rawWhite));
  const label = formatEvaluationScore(evaluation);
  const whiteAhead = rawWhite >= 50;

  if (orientation === "horizontal") {
    return (
      <div
        role="region"
        aria-label={`Avaliação da posição: ${label}`}
        className="relative flex h-7 w-full items-center overflow-hidden rounded-sm border-2 border-line bg-[#231a12]"
      >
        <div
          aria-hidden="true"
          style={{
            width: `${whitePct}%`,
            marginLeft: flipped ? "auto" : undefined,
          }}
          className="h-full bg-[#fffaf0] transition-[width] duration-200"
        />
        <span
          className="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 rounded-sm border border-[#1f1710] bg-[#fffaf0] px-1.5 py-0.5 font-mono text-xs leading-none font-bold text-[#1f1710]"
        >
          {label}
        </span>
      </div>
    );
  }

  return (
    <div
      role="region"
      aria-label={`Avaliação da posição: ${label}`}
      className="relative flex h-full min-h-[20rem] w-8 flex-col overflow-hidden rounded-sm border-2 border-line bg-[#231a12]"
    >
      <div
        aria-hidden="true"
        style={{
          height: `${whitePct}%`,
          marginTop: flipped ? undefined : "auto",
        }}
        className="w-full bg-[#fffaf0] transition-[height] duration-200"
      />
      <span
        className={`pointer-events-none absolute inset-x-0.5 text-center font-mono text-[0.65rem] leading-tight font-bold ${
          whiteAhead !== flipped
            ? "bottom-1 rounded-xs border border-[#1f1710] bg-[#fffaf0] py-0.5 text-[#1f1710]"
            : "top-1 rounded-xs border border-[#fffaf0]/60 bg-[#231a12] py-0.5 text-[#fffaf0]"
        }`}
      >
        {label}
      </span>
    </div>
  );
}
