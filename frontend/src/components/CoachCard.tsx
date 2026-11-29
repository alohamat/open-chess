import { CLASSIFICATION_META, formatEvaluationScore } from "../chess/review/classification";
import type { ReviewedPly } from "../chess/review/types";
import { isSuboptimalClassification } from "../chess/review/useGameReview";
import ClassificationBadge from "./ClassificationBadge";

export interface CoachCardProps {
  latestPly: ReviewedPly | null;
  latestBotPly?: ReviewedPly | null;
  isAnalyzing?: boolean;
  canRetry: boolean;
  showBestArrow: boolean;
  onToggleBestArrow: () => void;
  onRetryMove: () => void;
}

function formatMoveLabel(ply: ReviewedPly): string {
  return `${Math.ceil(ply.ply / 2)}${ply.color === "w" ? "." : "..."} ${ply.san}`;
}

function formatAccuracyPct(val: number): string {
  return `${val.toFixed(1).replace(".", ",")}%`;
}

export default function CoachCard({
  latestPly,
  latestBotPly,
  isAnalyzing = false,
  canRetry,
  showBestArrow,
  onToggleBestArrow,
  onRetryMove,
}: CoachCardProps) {
  const isError = latestPly ? isSuboptimalClassification(latestPly.classification) : false;
  const moveLabel = latestPly ? formatMoveLabel(latestPly) : null;

  const botOpportunity =
    latestBotPly &&
    (!latestPly || latestBotPly.ply > latestPly.ply) &&
    isSuboptimalClassification(latestBotPly.classification) &&
    latestBotPly.evalAfter.terminal === null
      ? latestBotPly
      : null;

  return (
    <section
      aria-labelledby="coach-title"
      className="grid gap-2.5 rounded-sm border-2 border-line bg-surface p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 id="coach-title" className="font-display text-lg font-bold">
            Treinador
          </h2>
          {isAnalyzing && (
            <span className="rounded-full border border-line bg-paper px-2 py-0.5 text-[11px] font-semibold text-ink-soft">
              Analisando...
            </span>
          )}
        </div>
        {latestPly && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-sm font-bold">{moveLabel}</span>
            <ClassificationBadge classification={latestPly.classification} withLabel />
          </div>
        )}
      </div>

      {!latestPly ? (
        <p className="text-sm text-ink-soft">
          {isAnalyzing
            ? "Avaliando lance em tempo real..."
            : "Faça seu primeiro lance para receber selos nas peças e revisão em tempo real."}
        </p>
      ) : (
        <>
          <p className="text-sm font-semibold">{latestPly.comment}</p>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="rounded-sm border border-line/60 bg-paper px-2 py-0.5 font-mono font-semibold">
              Precisão do lance: {formatAccuracyPct(latestPly.accuracy)}
            </span>
            <span className="rounded-sm border border-line/60 bg-paper px-2 py-0.5 font-mono font-semibold">
              Avaliação: {formatEvaluationScore(latestPly.evalAfter)}
            </span>
          </div>

          {botOpportunity && (
            <div className="flex items-start gap-2 rounded-sm border-2 border-line bg-paper p-2 text-xs">
              <ClassificationBadge
                classification={botOpportunity.classification}
                size="sm"
              />
              <p className="font-semibold">
                Oportunidade tática: {formatMoveLabel(botOpportunity)} do treinador foi{" "}
                {CLASSIFICATION_META[botOpportunity.classification].label.toLowerCase()}. Procure
                como explorar!
              </p>
            </div>
          )}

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
