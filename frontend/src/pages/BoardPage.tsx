import { useState } from "react";
import Board from "../components/Board";
import { COLOR_NAME } from "../chess/pieces";
import { useChessGame } from "../chess/useChessGame";

const buttonClass =
  "min-h-11 rounded-sm border-2 border-ink px-4 font-semibold hover:bg-sq-light active:translate-y-px active:bg-sq-dark disabled:border-ink-soft/40 disabled:text-ink-soft/60 disabled:hover:bg-transparent";

export default function BoardPage() {
  const chess = useChessGame();
  const [flipped, setFlipped] = useState(false);
  const { status, history } = chess;

  const over = status.kind !== "playing";
  const statusText =
    status.kind === "checkmate"
      ? `Xeque-mate. Vitória das ${COLOR_NAME[status.winner]}.`
      : status.kind === "draw"
        ? `Empate: ${status.reason}.`
        : status.check
          ? `Xeque! Vez das ${COLOR_NAME[status.turn]}.`
          : `Vez das ${COLOR_NAME[status.turn]}.`;

  const pairs: { n: number; w: string; b?: string }[] = [];
  history.forEach((m, i) => {
    if (i % 2 === 0) pairs.push({ n: i / 2 + 1, w: m.san });
    else pairs[pairs.length - 1].b = m.san;
  });

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-6xl flex-col gap-4 px-3 py-4 sm:gap-6 sm:px-6 sm:py-8">
      <header>
        <h1 className="font-display text-2xl font-bold sm:text-3xl">open-chess</h1>
      </header>

      <main className="grid items-start gap-4 sm:gap-6 lg:grid-cols-[minmax(0,40rem)_minmax(16rem,1fr)]">
        <div className="mx-auto w-full max-w-[min(40rem,calc(100dvh-9rem))] min-w-0 lg:max-w-none">
          <Board
            rows={chess.rows}
            turn={chess.turn}
            flipped={flipped}
            interactive={!over}
            lastMove={chess.lastMove}
            kingInCheck={chess.kingInCheck}
            pending={chess.pending}
            legalTargets={chess.legalTargets}
            onMove={chess.tryMove}
            onPromote={chess.confirmPromotion}
            onCancelPromotion={chess.cancelPromotion}
          />
        </div>

        <aside className="grid min-w-0 gap-4 sm:grid-cols-2 sm:items-start lg:grid-cols-1">
          <section className="grid gap-3">
            <p
              role="status"
              aria-live="polite"
              className={`rounded-sm border-2 border-ink px-3 py-2 font-display text-lg font-bold ${over ? "bg-accent text-accent-ink" : "bg-sq-light"}`}
            >
              {statusText}
            </p>
            <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-3 sm:grid-cols-1 lg:grid-cols-3">
              <button type="button" className={buttonClass} onClick={chess.undo} disabled={history.length === 0}>
                Desfazer
              </button>
              <button type="button" className={buttonClass} onClick={() => setFlipped((f) => !f)}>
                Virar tabuleiro
              </button>
              <button type="button" className={buttonClass} onClick={chess.reset}>
                Nova partida
              </button>
            </div>
          </section>

          <section aria-labelledby="moves-title">
            <h2 id="moves-title" className="font-display text-lg font-bold">
              Lances
            </h2>
            {pairs.length === 0 ? (
              <p className="mt-2 text-ink-soft">Nenhum lance ainda. As brancas começam.</p>
            ) : (
              <ol className="mt-2 grid max-h-56 grid-cols-[auto_1fr_1fr] gap-x-4 gap-y-1 overflow-y-auto font-mono text-sm lg:max-h-80">
                {pairs.map((p) => (
                  <li key={p.n} className="col-span-3 grid grid-cols-subgrid">
                    <span className="text-ink-soft">{p.n}.</span>
                    <span>{p.w}</span>
                    <span>{p.b ?? ""}</span>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </aside>
      </main>
    </div>
  );
}
