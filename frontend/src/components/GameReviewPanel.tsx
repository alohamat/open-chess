import type { Move } from "chess.js";
import { useEffect, useRef } from "react";
import {
  ALL_CLASSIFICATIONS,
  CLASSIFICATION_META,
  formatEvaluationScore,
} from "../chess/review/classification";
import type { MatchReviewSummary, PositionEvaluation, ReviewedPly } from "../chess/review/types";
import type { ReviewStatus } from "../chess/review/useGameReview";
import ClassificationBadge from "./ClassificationBadge";

const btnClass =
  "min-h-11 rounded-sm border-2 border-line bg-paper px-2.5 py-1.5 text-sm font-semibold hover:bg-surface active:translate-y-px active:bg-surface-strong disabled:border-ink-soft/40 disabled:bg-transparent disabled:text-ink-soft/60 disabled:hover:bg-transparent";

function formatAccuracy(val: number | null): string {
  if (val === null) return "N/D";
  return `${val.toFixed(1).replace(".", ",")}%`;
}

export interface GameReviewPanelProps {
  status: ReviewStatus;
  error: string | null;
  progress: { completed: number; total: number };
  history: Move[];
  plies: (ReviewedPly | undefined)[];
  summary: MatchReviewSummary;
  reviewPly: number;
  hasKeyErrors: boolean;
  showBestArrow: boolean;
  onSelectPly: (ply: number) => void;
  onStepTo: (ply: number, playForwardSound: boolean) => void;
  onNextError: () => void;
  onToggleBestArrow: () => void;
  onFlipBoard: () => void;
  onRetryReview: () => void;
  onCancelReview: () => void;
  onExitReview: () => void;
  onNewMatch: () => void;
  newMatchLabel?: string;
  onExportPgn?: () => void;
  inVariation?: boolean;
  variationMoves?: Move[];
  variationEval?: PositionEvaluation | null;
  variationAnalyzing?: boolean;
  onStepVariationBack?: () => void;
  onExitVariation?: () => void;
}

export default function GameReviewPanel({
  status,
  error,
  progress,
  history,
  plies,
  summary,
  reviewPly,
  hasKeyErrors,
  showBestArrow,
  onSelectPly,
  onStepTo,
  onNextError,
  onToggleBestArrow,
  onFlipBoard,
  onRetryReview,
  onCancelReview,
  onExitReview,
  onNewMatch,
  newMatchLabel = "Nova partida",
  onExportPgn,
  inVariation = false,
  variationMoves = [],
  variationEval = null,
  variationAnalyzing = false,
  onStepVariationBack,
  onExitVariation,
}: GameReviewPanelProps) {
  const totalPlies = history.length;
  const currentReviewed = reviewPly >= 1 ? plies[reviewPly - 1] : undefined;
  const pct =
    progress.total > 0 ? Math.round((progress.completed / progress.total) * 100) : 0;
  const moveListRef = useRef<HTMLOListElement>(null);

  useEffect(() => {
    if (status !== "ready" || reviewPly < 1) return;
    const activeBtn = moveListRef.current?.querySelector<HTMLElement>('[aria-current="step"]');
    if (!activeBtn || typeof activeBtn.scrollIntoView !== "function") return;
    const reducedMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    activeBtn.scrollIntoView({
      block: "nearest",
      behavior: reducedMotion ? "auto" : "smooth",
    });
  }, [reviewPly, status]);

  const pairs: { moveNumber: number; whiteIdx: number; blackIdx?: number }[] = [];
  for (let i = 0; i < history.length; i += 2) {
    pairs.push({
      moveNumber: i / 2 + 1,
      whiteIdx: i,
      blackIdx: i + 1 < history.length ? i + 1 : undefined,
    });
  }

  return (
    <section aria-labelledby="review-title" className="grid min-w-0 gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="review-title" className="font-display text-xl font-bold">
          Revisão da partida
        </h2>
        <button type="button" onClick={onExitReview} className={btnClass}>
          Sair da revisão
        </button>
      </div>

      {status === "analyzing" && (
        <div
          role="status"
          aria-live="polite"
          className="grid gap-3 rounded-sm border-2 border-line bg-surface p-4"
        >
          <p className="font-display text-base font-bold">
            Analisando lance {Math.min(progress.completed + 1, progress.total)} de{" "}
            {progress.total}...
          </p>
          <div
            role="progressbar"
            aria-label="Progresso da revisão"
            aria-valuemin={0}
            aria-valuemax={progress.total}
            aria-valuenow={progress.completed}
            className="h-4 w-full overflow-hidden rounded-sm border-2 border-line bg-paper"
          >
            <div
              style={{ width: `${pct}%` }}
              className="h-full bg-accent transition-[width] duration-150"
            />
          </div>
          <button type="button" onClick={onCancelReview} className={btnClass}>
            Cancelar revisão
          </button>
        </div>
      )}

      {status === "error" && (
        <div
          role="alert"
          className="grid gap-2 rounded-sm border-2 border-line bg-surface p-3"
        >
          <p className="text-sm font-semibold">
            {error ?? "Não foi possível analisar os lances com o Stockfish."}
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onRetryReview}
              className="min-h-11 rounded-sm border-2 border-line bg-accent px-3 text-sm font-semibold text-accent-ink hover:opacity-95 active:translate-y-px"
            >
              Tentar novamente
            </button>
            <button type="button" onClick={onExitReview} className={btnClass}>
              Fechar
            </button>
          </div>
        </div>
      )}

      {status === "ready" && (
        <>
          <div className="grid gap-3 rounded-sm border-2 border-line bg-surface p-3">
            {summary.openingName && (
              <p className="text-xs font-semibold text-ink-soft">
                Abertura: <span className="text-ink">{summary.openingName}</span>
              </p>
            )}

            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-sm border-2 border-line bg-paper p-2.5 text-center">
                <p className="text-xs font-semibold text-ink-soft">Precisão Brancas</p>
                <p className="mt-0.5 font-display text-xl font-bold">
                  {formatAccuracy(summary.whiteAccuracy)}
                </p>
              </div>
              <div className="rounded-sm border-2 border-line bg-paper p-2.5 text-center">
                <p className="text-xs font-semibold text-ink-soft">Precisão Pretas</p>
                <p className="mt-0.5 font-display text-xl font-bold">
                  {formatAccuracy(summary.blackAccuracy)}
                </p>
              </div>
            </div>

            <dl className="grid grid-cols-[2.5rem_1fr_2.5rem] items-center gap-x-2 gap-y-1 text-xs">
              {ALL_CLASSIFICATIONS.map((key) => {
                const meta = CLASSIFICATION_META[key];
                const wCount = summary.counts.w[key];
                const bCount = summary.counts.b[key];
                return (
                  <div key={key} className="col-span-3 grid grid-cols-subgrid items-center py-0.5">
                    <dd
                      className={`text-center font-mono font-bold ${
                        wCount === 0 ? "text-ink-soft" : "text-ink"
                      }`}
                    >
                      {wCount}
                    </dd>
                    <dt className="flex items-center gap-2 font-semibold">
                      <ClassificationBadge classification={key} size="sm" />
                      <span>{meta.label}</span>
                    </dt>
                    <dd
                      className={`text-center font-mono font-bold ${
                        bCount === 0 ? "text-ink-soft" : "text-ink"
                      }`}
                    >
                      {bCount}
                    </dd>
                  </div>
                );
              })}
            </dl>
          </div>

          <div className="grid gap-2 rounded-sm border-2 border-line bg-surface p-3">
            {inVariation ? (
              <div data-testid="review-variation-card" className="grid gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-display text-sm font-bold">
                    Variante paralela ({variationMoves.length}{" "}
                    {variationMoves.length === 1 ? "lance" : "lances"})
                  </span>
                  <span className="rounded-sm border border-line bg-paper px-2 py-0.5 font-mono text-xs font-bold">
                    {variationAnalyzing
                      ? "Analisando..."
                      : variationEval
                        ? formatEvaluationScore(variationEval)
                        : "—"}
                  </span>
                </div>
                <p className="rounded-sm border border-line bg-paper px-2 py-1 font-mono text-xs">
                  {variationMoves.map((m) => m.san).join(" ")}
                </p>
                {variationEval?.bestMove && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-sm border border-line bg-paper px-2.5 py-1.5 text-xs">
                    <span className="font-mono font-semibold">
                      Melhor resposta: {variationEval.bestMove.from}→{variationEval.bestMove.to}
                      {variationEval.bestMove.promotion ?? ""}
                    </span>
                    <button
                      type="button"
                      onClick={onToggleBestArrow}
                      aria-pressed={showBestArrow}
                      className="min-h-11 rounded-sm border-2 border-line bg-surface px-2.5 py-1 font-semibold hover:bg-surface-strong active:translate-y-px"
                    >
                      {showBestArrow ? "Ocultar seta" : "Mostrar seta"}
                    </button>
                  </div>
                )}
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={onStepVariationBack}
                    className={btnClass}
                  >
                    Desfazer lance
                  </button>
                  <button
                    type="button"
                    onClick={onExitVariation}
                    className={btnClass}
                  >
                    Voltar à partida
                  </button>
                </div>
              </div>
            ) : !currentReviewed ? (
              <p className="text-sm text-ink-soft">
                Posição inicial. Avance para inspecionar cada lance avaliado.
              </p>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-base font-bold">
                      {Math.ceil(currentReviewed.ply / 2)}
                      {currentReviewed.color === "w" ? "." : "..."} {currentReviewed.san}
                    </span>
                    <ClassificationBadge
                      classification={currentReviewed.classification}
                      withLabel
                    />
                  </div>
                  <span className="rounded-sm border border-line bg-paper px-2 py-0.5 font-mono text-xs font-bold">
                    {formatEvaluationScore(currentReviewed.evalAfter)}
                  </span>
                </div>
                <p className="text-sm font-semibold">{currentReviewed.comment}</p>
                {currentReviewed.bestMoveSan && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-sm border border-line bg-paper px-2.5 py-1.5 text-xs">
                    <span className="font-mono font-semibold">
                      Melhor era: {currentReviewed.bestMoveSan}
                    </span>
                    <button
                      type="button"
                      onClick={onToggleBestArrow}
                      aria-pressed={showBestArrow}
                      className="min-h-11 rounded-sm border-2 border-line bg-surface px-2.5 py-1 font-semibold hover:bg-surface-strong active:translate-y-px"
                    >
                      {showBestArrow ? "Ocultar seta" : "Mostrar seta"}
                    </button>
                  </div>
                )}
              </>
            )}

            <div className="mt-1 grid grid-cols-4 gap-1.5">
              <button
                type="button"
                aria-label="Início da partida"
                className={btnClass}
                disabled={reviewPly <= 0}
                onClick={() => onStepTo(0, false)}
              >
                Início
              </button>
              <button
                type="button"
                aria-label="Lance anterior"
                className={btnClass}
                disabled={reviewPly <= 0}
                onClick={() => onStepTo(reviewPly - 1, false)}
              >
                Anterior
              </button>
              <button
                type="button"
                aria-label="Próximo lance"
                className={btnClass}
                disabled={reviewPly >= totalPlies}
                onClick={() => onStepTo(reviewPly + 1, true)}
              >
                Próximo
              </button>
              <button
                type="button"
                aria-label="Fim da partida"
                className={btnClass}
                disabled={reviewPly >= totalPlies}
                onClick={() => onStepTo(totalPlies, false)}
              >
                Fim
              </button>
            </div>

            <div className={`grid grid-cols-2 gap-2 ${onExportPgn ? "sm:grid-cols-4" : "sm:grid-cols-3"}`}>
              <button
                type="button"
                className={btnClass}
                disabled={!hasKeyErrors}
                onClick={onNextError}
              >
                Próximo erro
              </button>
              <button type="button" className={btnClass} onClick={onFlipBoard}>
                Virar tabuleiro
              </button>
              {onExportPgn && (
                <button type="button" className={btnClass} onClick={onExportPgn}>
                  Exportar PGN
                </button>
              )}
              <button type="button" className={btnClass} onClick={onNewMatch}>
                {newMatchLabel}
              </button>
            </div>
          </div>

          <div>
            <h3 className="font-display text-base font-bold">Lances avaliados</h3>
            <ol
              ref={moveListRef}
              className="mt-2 grid max-h-60 grid-cols-[auto_1fr_1fr] gap-1.5 overflow-y-auto font-mono text-sm"
            >
              {pairs.map((p) => {
                const wPly = p.whiteIdx + 1;
                const wRev = plies[p.whiteIdx];
                const bPly = p.blackIdx !== undefined ? p.blackIdx + 1 : null;
                const bRev = p.blackIdx !== undefined ? plies[p.blackIdx] : undefined;

                return (
                  <li
                    key={p.moveNumber}
                    className="col-span-3 grid grid-cols-subgrid items-center"
                  >
                    <span className="px-1 text-ink-soft">{p.moveNumber}.</span>
                    <button
                      type="button"
                      aria-current={reviewPly === wPly ? "step" : undefined}
                      onClick={() => onSelectPly(wPly)}
                      className={`flex min-h-11 items-center gap-1.5 rounded-sm border-2 px-2 py-1 text-left font-semibold active:translate-y-px ${
                        reviewPly === wPly
                          ? "border-line bg-accent text-accent-ink underline decoration-2 underline-offset-4"
                          : "border-line/40 bg-paper text-ink hover:bg-surface"
                      }`}
                    >
                      {wRev && (
                        <ClassificationBadge
                          classification={wRev.classification}
                          size="sm"
                        />
                      )}
                      <span>{history[p.whiteIdx].san}</span>
                    </button>
                    {bPly !== null && p.blackIdx !== undefined ? (
                      <button
                        type="button"
                        aria-current={reviewPly === bPly ? "step" : undefined}
                        onClick={() => onSelectPly(bPly)}
                        className={`flex min-h-11 items-center gap-1.5 rounded-sm border-2 px-2 py-1 text-left font-semibold active:translate-y-px ${
                          reviewPly === bPly
                            ? "border-line bg-accent text-accent-ink underline decoration-2 underline-offset-4"
                            : "border-line/40 bg-paper text-ink hover:bg-surface"
                        }`}
                      >
                        {bRev && (
                          <ClassificationBadge
                            classification={bRev.classification}
                            size="sm"
                          />
                        )}
                        <span>{history[p.blackIdx].san}</span>
                      </button>
                    ) : (
                      <span />
                    )}
                  </li>
                );
              })}
            </ol>
          </div>
        </>
      )}
    </section>
  );
}
