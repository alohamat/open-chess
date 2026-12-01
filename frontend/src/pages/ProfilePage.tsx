import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  clearMatchHistory,
  deleteMatchFromHistory,
  readMatchHistory,
  type SavedMatch,
} from "../chess/matchHistory";
import MatchHistoryList from "../components/MatchHistoryList";

export default function ProfilePage() {
  const navigate = useNavigate();
  const [matches, setMatches] = useState<SavedMatch[]>(() => readMatchHistory());

  const stats = useMemo(() => {
    let wins = 0;
    let draws = 0;
    let losses = 0;
    for (const m of matches) {
      if (m.result === "1/2-1/2") {
        draws += 1;
      } else if (
        (m.result === "1-0" && m.playerColor === "w") ||
        (m.result === "0-1" && m.playerColor === "b")
      ) {
        wins += 1;
      } else {
        losses += 1;
      }
    }
    return { total: matches.length, wins, draws, losses };
  }, [matches]);

  const handleReview = (match: SavedMatch) => {
    navigate("/learn", {
      state: {
        pgn: match.pgn,
        playerColor: match.playerColor,
      },
    });
  };

  const handleDelete = (id: string) => {
    setMatches(deleteMatchFromHistory(id));
  };

  const handleClearAll = () => {
    clearMatchHistory();
    setMatches([]);
  };

  return (
    <div className="mx-auto grid w-full max-w-4xl gap-6 px-3 py-4 sm:px-6 sm:py-8">
      <header className="grid gap-1">
        <h1 className="font-display text-2xl font-bold sm:text-3xl">Perfil</h1>
        <p className="text-sm text-ink-soft">
          Histórico local de partidas salvas neste navegador.
        </p>
      </header>

      <section aria-labelledby="stats-title" className="grid gap-2">
        <h2 id="stats-title" className="font-display text-lg font-bold">
          Resumo
        </h2>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div className="rounded-sm border-2 border-line bg-surface p-3">
            <p className="text-xs font-semibold text-ink-soft">Partidas</p>
            <p className="font-mono text-2xl font-bold">{stats.total}</p>
          </div>
          <div className="rounded-sm border-2 border-line bg-surface p-3">
            <p className="text-xs font-semibold text-ink-soft">Vitórias</p>
            <p className="font-mono text-2xl font-bold">{stats.wins}</p>
          </div>
          <div className="rounded-sm border-2 border-line bg-surface p-3">
            <p className="text-xs font-semibold text-ink-soft">Empates</p>
            <p className="font-mono text-2xl font-bold">{stats.draws}</p>
          </div>
          <div className="rounded-sm border-2 border-line bg-surface p-3">
            <p className="text-xs font-semibold text-ink-soft">Derrotas</p>
            <p className="font-mono text-2xl font-bold">{stats.losses}</p>
          </div>
        </div>
      </section>

      <section aria-labelledby="history-title" className="grid gap-3">
        <h2 id="history-title" className="font-display text-lg font-bold">
          Histórico de partidas
        </h2>
        <MatchHistoryList
          matches={matches}
          onReview={handleReview}
          onDelete={handleDelete}
          onClearAll={matches.length > 0 ? handleClearAll : undefined}
        />
      </section>
    </div>
  );
}
