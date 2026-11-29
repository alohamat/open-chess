import type { ReviewedPly } from "../chess/review/types";
import { isSuboptimalClassification } from "../chess/review/useGameReview";
import ClassificationBadge from "./ClassificationBadge";

export interface CoachCardProps {
  latestPly: ReviewedPly | null;
  canRetry: boolean;
  showBestArrow: boolean;
  onToggleBestArrow: () => void;
  onRetryMove: () => void;
}

export default function CoachCard({
  latestPly,
  canRetry,
  showBestArrow,
  onToggleBestArrow,
  onRetryMove,
}: CoachCardProps) {
  const isError = latestPly ? isSuboptimalClassification(latestPly.classification) : false;
  const moveLabel = latestPly
    ? `${Math.ceil(latestPly.ply / 2)}${latestPly.color === "w" ? "." : "..."} ${latestPly.san}`
    : null;

  return (
    <section
      aria-labelledby="coach-title"
      className="grid gap-2.5 rounded-sm border-2 border-line bg-surface p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="coach-title" className="font-display text-lg font-bold">
          Treinador
        </h2>
        {latestPly && (
          <div className="flex items-center gap-2">
            <span className="font-mono text-sm font-bold">{moveLabel}</span>
            <ClassificationBadge classification={latestPly.classification} withLabel />
          </div>
        )}
      </div>

      {!latestPly ? (
        <p className="text-sm text-ink-soft">
          Faça seu primeiro lance para receber avaliação e dicas em tempo real.
        </p>
      ) : (
        <>
          <p className="text-sm font-semibold">{latestPly.comment}</p>

          {showBestArrow && latestPly.bestMoveSan && (
            <p className="rounded-sm border border-line bg-paper px-2.5 py-1.5 font-mono text-xs font-semibold">
              Melhor lance sugerido: {latestPly.bestMoveSan}
            </p>
          )}

          {isError && (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {latestPly.bestMove && (
                <button
                  type="button"
                  onClick={onToggleBestArrow}
                  aria-pressed={showBestArrow}
                  className="min-h-11 rounded-sm border-2 border-line bg-paper px-3 py-1.5 text-sm font-semibold hover:bg-surface-strong active:translate-y-px"
                >
                  {showBestArrow ? "Ocultar melhor lance" : "Ver melhor lance"}
                </button>
              )}
              <button
                type="button"
                onClick={onRetryMove}
                disabled={!canRetry}
                className="min-h-11 rounded-sm border-2 border-line bg-accent px-3 py-1.5 text-sm font-semibold text-accent-ink hover:opacity-95 active:translate-y-px disabled:border-ink-soft/40 disabled:bg-transparent disabled:text-ink-soft/60"
              >
                Tentar outro lance
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
