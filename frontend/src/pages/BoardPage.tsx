import { useEffect, useState } from "react";
import { useSound } from "../audio/soundContext";
import Board from "../components/Board";
import MatchSetupPanel from "../components/MatchSetupPanel";
import { COLOR_NAME } from "../chess/pieces";
import { useChessGame, type UseChessGameOptions } from "../chess/useChessGame";
import { SoundOffIcon, SoundOnIcon } from "../layout/icons";

const buttonClass =
  "min-h-11 rounded-sm border-2 border-line bg-paper px-3 py-1.5 font-semibold hover:bg-surface active:translate-y-px active:bg-surface-strong disabled:border-ink-soft/40 disabled:bg-transparent disabled:text-ink-soft/60 disabled:hover:bg-transparent";

interface BoardPageProps {
  gameOptions?: UseChessGameOptions;
}

export default function BoardPage({ gameOptions }: BoardPageProps) {
  const { soundEnabled, toggleSound, playSound } = useSound();
  const chess = useChessGame({
    ...gameOptions,
    onSound: (cue) => {
      playSound(cue);
      gameOptions?.onSound?.(cue);
    },
  });
  const { status, history, botStatus, botError } = chess;

  const [confirmingResign, setConfirmingResign] = useState(false);
  const disarmKey = `${chess.matchStarted}:${history.length}:${chess.setupOpen}:${status.kind}`;
  const [seenDisarmKey, setSeenDisarmKey] = useState(disarmKey);
  if (seenDisarmKey !== disarmKey) {
    setSeenDisarmKey(disarmKey);
    if (confirmingResign) {
      setConfirmingResign(false);
    }
  }

  useEffect(() => {
    if (!confirmingResign) return;
    const timer = window.setTimeout(() => setConfirmingResign(false), 4000);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setConfirmingResign(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [confirmingResign]);

  const over = status.kind !== "playing";
  const statusText =
    status.kind === "checkmate"
      ? `Xeque-mate. Vitória das ${COLOR_NAME[status.winner]}.`
      : status.kind === "resigned"
        ? `Vitória das ${COLOR_NAME[status.winner]} por desistência.`
        : status.kind === "draw"
          ? `Empate: ${status.reason}.`
          : botStatus === "loading"
            ? "Carregando Stockfish..."
            : botStatus === "thinking"
              ? "Stockfish pensando..."
              : status.check
                ? `Xeque! Vez das ${COLOR_NAME[status.turn]}.`
                : `Vez das ${COLOR_NAME[status.turn]}.`;

  const pairs: { n: number; w: string; b?: string }[] = [];
  history.forEach((m, i) => {
    if (i % 2 === 0) pairs.push({ n: i / 2 + 1, w: m.san });
    else pairs[pairs.length - 1].b = m.san;
  });

  const handleResignClick = () => {
    if (!chess.canResign) return;
    if (!confirmingResign) {
      setConfirmingResign(true);
      return;
    }
    setConfirmingResign(false);
    chess.resign();
  };

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-3 py-4 sm:gap-6 sm:px-6 sm:py-8">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-2xl font-bold sm:text-3xl">Jogar</h1>
        <button
          type="button"
          role="switch"
          aria-checked={soundEnabled}
          onClick={toggleSound}
          className={`inline-flex min-h-11 items-center gap-2 rounded-sm border-2 border-line px-3 py-1.5 text-sm font-semibold active:translate-y-px ${
            soundEnabled
              ? "bg-surface text-ink hover:bg-surface-strong"
              : "bg-paper text-ink hover:bg-surface-strong"
          }`}
        >
          {soundEnabled ? (
            <SoundOnIcon className="size-5 shrink-0" />
          ) : (
            <SoundOffIcon className="size-5 shrink-0" />
          )}
          <span className="sr-only">Efeitos sonoros, </span>
          <span>{soundEnabled ? "Som: ligado" : "Som: mudo"}</span>
        </button>
      </header>

      <div className="grid items-start gap-4 sm:gap-6 lg:grid-cols-[minmax(0,40rem)_minmax(20rem,1fr)]">
        <div className="mx-auto w-full max-w-[min(40rem,calc(100dvh-12rem))] min-w-0 lg:max-w-none">
          <Board
            rows={chess.rows}
            turn={chess.turn}
            flipped={chess.flipped}
            interactive={chess.canPlayerMove}
            lastMove={chess.lastMove}
            kingInCheck={chess.kingInCheck}
            pending={chess.pending}
            legalTargets={chess.legalTargets}
            onMove={chess.tryMove}
            onPromote={chess.confirmPromotion}
            onCancelPromotion={chess.cancelPromotion}
            onIllegalMove={() => playSound("illegal")}
          />
        </div>

        <aside className="grid min-w-0 gap-4">
          <div className="grid gap-3">
            <MatchSetupPanel
              open={chess.setupOpen}
              config={chess.config}
              playerColor={chess.playerColor}
              onChange={chess.setConfig}
              onStart={() => chess.startMatch()}
            />

            <p
              role="status"
              aria-live="polite"
              className={`rounded-sm border-2 border-line px-3 py-2 font-display text-lg font-bold ${
                over ? "bg-accent text-accent-ink" : "bg-surface"
              }`}
            >
              {statusText}
            </p>

            {botStatus === "error" && (
              <div
                role="alert"
                className="grid gap-2 rounded-sm border-2 border-line bg-surface p-3"
              >
                <p className="text-sm font-semibold">
                  {botError ?? "Não foi possível calcular o lance do Stockfish."}
                </p>
                <button
                  type="button"
                  onClick={chess.retryBotMove}
                  className="min-h-11 rounded-sm border-2 border-line bg-accent px-3 text-sm font-semibold text-accent-ink hover:opacity-95 active:translate-y-px"
                >
                  Tentar novamente
                </button>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                className={buttonClass}
                onClick={chess.undo}
                disabled={!chess.canUndo}
              >
                Desfazer
              </button>
              <button
                type="button"
                className={buttonClass}
                onClick={() => chess.setFlipped((f) => !f)}
              >
                Virar tabuleiro
              </button>
              <button
                type="button"
                onClick={handleResignClick}
                disabled={!chess.canResign}
                className={
                  confirmingResign
                    ? "min-h-11 rounded-sm border-2 border-line bg-accent px-3 py-1.5 font-semibold text-accent-ink underline decoration-2 underline-offset-4 active:translate-y-px"
                    : buttonClass
                }
              >
                {confirmingResign ? "Confirmar desistência?" : "Desistir"}
              </button>
              <button
                type="button"
                className={buttonClass}
                onClick={chess.openSetup}
              >
                Nova partida
              </button>
            </div>
          </div>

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
      </div>
    </div>
  );
}
