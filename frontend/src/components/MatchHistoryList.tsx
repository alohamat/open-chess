import type { SavedMatch } from "../chess/matchHistory";
import { downloadPgnFile } from "../chess/pgn";

interface MatchHistoryListProps {
  matches: SavedMatch[];
  totalCount?: number;
  hasMore?: boolean;
  isLoadingMore?: boolean;
  onLoadMore?: () => void;
  onReview: (match: SavedMatch) => void;
  onDelete: (id: string) => void;
  onClearAll?: () => void;
}

const MODE_LABEL: Record<SavedMatch["mode"], string> = {
  bot: "Contra bot",
  local: "2 jogadores",
  online: "Sala privada",
};

function formatDatePtBr(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function MatchHistoryList({
  matches,
  totalCount,
  hasMore = false,
  isLoadingMore = false,
  onLoadMore,
  onReview,
  onDelete,
  onClearAll,
}: MatchHistoryListProps) {
  if (matches.length === 0) {
    return (
      <p className="rounded-sm border-2 border-line bg-surface px-4 py-3 text-sm text-ink-soft">
        Nenhuma partida salva ainda. Conclua uma partida para vê-la aqui.
      </p>
    );
  }

  const countLabel =
    totalCount !== undefined && totalCount > matches.length
      ? `Exibindo ${matches.length} de ${totalCount} partidas`
      : `${matches.length} ${matches.length === 1 ? "partida salva" : "partidas salvas"}`;

  return (
    <div className="grid gap-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-ink-soft">{countLabel}</p>
        {onClearAll && (
          <button
            type="button"
            onClick={onClearAll}
            className="min-h-11 rounded-sm border-2 border-line bg-paper px-3 py-1 text-xs font-semibold hover:bg-surface-strong active:translate-y-px"
          >
            Limpar histórico
          </button>
        )}
      </div>

      <ul className="grid gap-2.5">
        {matches.map((match) => {
          const playerAccuracy =
            match.accuracy != null
              ? match.playerColor === "w"
                ? match.accuracy.white
                : match.accuracy.black
              : null;

          return (
            <li
              key={match.id}
              className="grid gap-2 rounded-sm border-2 border-line bg-surface p-3 sm:grid-cols-[1fr_auto] sm:items-center"
            >
              <div className="grid gap-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-sm border border-line bg-paper px-2 py-0.5 text-xs font-semibold">
                    {MODE_LABEL[match.mode]}
                  </span>
                  <span className="rounded-sm border border-line bg-paper px-2 py-0.5 font-mono text-xs font-semibold">
                    {match.timeControl}
                  </span>
                  <span className="font-mono text-sm font-bold">{match.result}</span>
                  {playerAccuracy !== null && (
                    <span className="rounded-sm border border-line bg-accent px-2 py-0.5 text-xs font-semibold text-accent-ink">
                      Precisão: {Math.round(playerAccuracy)}%
                    </span>
                  )}
                </div>

                <p className="text-sm font-semibold">
                  {match.whiteName} vs {match.blackName}
                </p>
                <p className="text-xs text-ink-soft">
                  {match.resultReason} · {match.movesCount}{" "}
                  {match.movesCount === 1 ? "lance" : "lances"} · {formatDatePtBr(match.playedAt)}
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => onReview(match)}
                  className="min-h-11 rounded-sm border-2 border-line bg-accent px-3 py-1.5 text-xs font-semibold text-accent-ink hover:opacity-95 active:translate-y-px"
                >
                  Revisar
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadPgnFile(match.pgn, `partida-${match.id.slice(0, 8)}.pgn`)
                  }
                  className="min-h-11 rounded-sm border-2 border-line bg-paper px-3 py-1.5 text-xs font-semibold hover:bg-surface-strong active:translate-y-px"
                >
                  Baixar PGN
                </button>
                <button
                  type="button"
                  onClick={() => onDelete(match.id)}
                  aria-label={`Excluir partida ${match.whiteName} vs ${match.blackName}`}
                  className="min-h-11 rounded-sm border-2 border-line bg-paper px-3 py-1.5 text-xs font-semibold hover:bg-surface-strong active:translate-y-px"
                >
                  Excluir
                </button>
              </div>
            </li>
          );
        })}
      </ul>

      {hasMore && onLoadMore && (
        <div className="flex justify-center pt-1">
          <button
            type="button"
            onClick={onLoadMore}
            disabled={isLoadingMore}
            className="min-h-11 rounded-sm border-2 border-line bg-paper px-4 py-2 text-sm font-semibold hover:bg-surface-strong active:translate-y-px disabled:opacity-60"
          >
            {isLoadingMore ? "Carregando..." : "Carregar mais partidas"}
          </button>
        </div>
      )}
    </div>
  );
}
