import { useId, useState } from "react";
import { useSound } from "../audio/soundContext";
import { readAutoFlip2P, writeAutoFlip2P } from "../chess/boardSettings";
import {
  COACH_DELAY_PRESETS_MS,
  COACH_DELAY_STEP_MS,
  DEFAULT_COACH_DELAY_MS,
  MAX_COACH_DELAY_MS,
  MIN_COACH_DELAY_MS,
  useCoachSettings,
} from "../chess/coachSettingsContext";
import { SoundOffIcon, SoundOnIcon } from "../layout/icons";
import { PIECE_SETS } from "../chess/pieceSets";
import PieceIcon from "../components/PieceIcon";
import { THEMES, searchThemes } from "../theme/themes";
import { useTheme } from "../theme/ThemeProvider";

function formatSeconds(ms: number): string {
  const sec = ms / 1000;
  return Number.isInteger(sec) ? `${sec} s` : `${sec.toFixed(1).replace(".", ",")} s`;
}

export default function SettingsPage() {
  const { theme, setTheme, pieceSet, setPieceSet } = useTheme();
  const { soundEnabled, toggleSound } = useSound();
  const { coachMoveDelayMs, setCoachMoveDelayMs } = useCoachSettings();
  const [autoFlip2P, setAutoFlip2P] = useState(() => readAutoFlip2P());
  const [query, setQuery] = useState("");
  const searchId = useId();
  const coachDelayId = useId();
  const results = searchThemes(query);

  return (
    <div className="mx-auto w-full max-w-3xl px-3 py-4 sm:px-6 sm:py-8">
      <h1 className="font-display text-2xl font-bold sm:text-3xl">Configurações</h1>

      <section aria-labelledby="sound-title" className="mt-6">
        <h2 id="sound-title" className="font-display text-xl font-bold">
          Som
        </h2>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-sm border-2 border-line bg-surface p-3 sm:p-4">
          <div className="min-w-0 flex-1">
            <p className="font-display text-lg font-bold">Efeitos sonoros</p>
            <p className="text-sm text-ink-soft">
              Toques de madeira ao iniciar partida, mover peças, capturar, dar xeque e encerrar.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={soundEnabled}
            onClick={toggleSound}
            className={`inline-flex min-h-11 items-center gap-2 rounded-sm border-2 border-line px-3 py-1.5 text-sm font-semibold active:translate-y-px ${
              soundEnabled
                ? "bg-accent text-accent-ink underline decoration-2 underline-offset-4 hover:opacity-95"
                : "bg-paper text-ink hover:bg-surface-strong"
            }`}
          >
            {soundEnabled ? (
              <SoundOnIcon className="size-5 shrink-0" />
            ) : (
              <SoundOffIcon className="size-5 shrink-0" />
            )}
            <span className="sr-only">Efeitos sonoros, </span>
            <span>{soundEnabled ? "Ativado" : "Silenciado"}</span>
          </button>
        </div>
      </section>

      <section aria-labelledby="board-settings-title" className="mt-8">
        <h2 id="board-settings-title" className="font-display text-xl font-bold">
          Tabuleiro
        </h2>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-sm border-2 border-line bg-surface p-3 sm:p-4">
          <div className="min-w-0 flex-1">
            <p className="font-display text-lg font-bold">Virar tabuleiro no modo 2 jogadores</p>
            <p className="text-sm text-ink-soft">
              Gira o tabuleiro automaticamente a cada lance para o lado de quem joga.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={autoFlip2P}
            onClick={() => {
              const next = !autoFlip2P;
              setAutoFlip2P(next);
              writeAutoFlip2P(next);
            }}
            className={`inline-flex min-h-11 items-center gap-2 rounded-sm border-2 border-line px-3 py-1.5 text-sm font-semibold active:translate-y-px ${
              autoFlip2P
                ? "bg-accent text-accent-ink underline decoration-2 underline-offset-4 hover:opacity-95"
                : "bg-paper text-ink hover:bg-surface-strong"
            }`}
          >
            <span className="sr-only">Virar tabuleiro no modo 2 jogadores, </span>
            <span>{autoFlip2P ? "Ativado" : "Desativado"}</span>
          </button>
        </div>
      </section>

      <section aria-labelledby="coach-settings-title" className="mt-8">
        <h2 id="coach-settings-title" className="font-display text-xl font-bold">
          Bot Treinador
        </h2>
        <div className="mt-3 grid gap-3 rounded-sm border-2 border-line bg-surface p-3 sm:p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <label htmlFor={coachDelayId} className="font-display text-lg font-bold">
              Tempo de resposta do treinador
            </label>
            <span className="rounded-sm border-2 border-line bg-paper px-2.5 py-0.5 font-mono text-sm font-bold">
              {formatSeconds(coachMoveDelayMs)}
              {coachMoveDelayMs === DEFAULT_COACH_DELAY_MS ? " (padrão)" : ""}
            </span>
          </div>
          <p className="text-sm text-ink-soft">
            Intervalo que o treinador aguarda antes de jogar, dando tempo para você ver o selo de
            revisão na peça e ler a dica em tempo real.
          </p>
          <input
            id={coachDelayId}
            type="range"
            min={MIN_COACH_DELAY_MS}
            max={MAX_COACH_DELAY_MS}
            step={COACH_DELAY_STEP_MS}
            value={coachMoveDelayMs}
            onChange={(e) => setCoachMoveDelayMs(Number(e.target.value))}
            className="min-h-11 w-full accent-accent"
          />
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
            {COACH_DELAY_PRESETS_MS.map((presetMs) => {
              const active = coachMoveDelayMs === presetMs;
              return (
                <button
                  key={presetMs}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setCoachMoveDelayMs(presetMs)}
                  className={`min-h-11 rounded-sm border-2 border-line px-2 py-1.5 text-sm font-semibold active:translate-y-px ${
                    active
                      ? "bg-accent text-accent-ink underline decoration-2 underline-offset-4"
                      : "bg-paper text-ink hover:bg-surface-strong"
                  }`}
                >
                  {formatSeconds(presetMs)}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      <section aria-labelledby="piece-set-title" className="mt-8">
        <h2 id="piece-set-title" className="font-display text-xl font-bold">
          Estilo das peças
        </h2>
        <p className="mt-1 text-sm text-ink-soft">
          Cada tema aplica um estilo padrão, mas você pode combinar qualquer conjunto de peças SVG.
        </p>
        <fieldset className="mt-3 min-w-0 border-0 p-0">
          <legend className="sr-only">Estilo das peças</legend>
          <ul className="grid gap-3 sm:grid-cols-2">
            {PIECE_SETS.map((set) => {
              const checked = pieceSet === set.id;
              return (
                <li key={set.id}>
                  <label
                    className={`flex h-full cursor-pointer items-center gap-3 rounded-sm border-2 border-line bg-surface p-3 hover:bg-surface-strong has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent ${checked ? "ring-4 ring-accent" : ""}`}
                  >
                    <input
                      type="radio"
                      name="pieceSet"
                      value={set.id}
                      checked={checked}
                      onChange={() => setPieceSet(set.id)}
                      className="sr-only"
                    />
                    <span
                      aria-hidden
                      className="grid shrink-0 grid-cols-2 overflow-hidden rounded-sm border border-black/30"
                    >
                      <span className="flex size-8 items-center justify-center bg-sq-light p-1">
                        <PieceIcon type="n" color="w" pieceSet={set.id} />
                      </span>
                      <span className="flex size-8 items-center justify-center bg-sq-dark p-1">
                        <PieceIcon type="k" color="b" pieceSet={set.id} />
                      </span>
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center justify-between gap-2 font-display text-base font-bold">
                        {set.name}
                        {checked && <span className="text-xs font-sans font-semibold">Em uso</span>}
                      </span>
                      <span className="block text-xs text-ink-soft">{set.description}</span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        </fieldset>
      </section>

      <section aria-labelledby="theme-title" className="mt-8">
        <h2 id="theme-title" className="font-display text-xl font-bold">
          Tema
        </h2>

        <label htmlFor={searchId} className="mt-3 block font-semibold">
          Buscar tema
        </label>
        <input
          id={searchId}
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Ex.: escuro, vidro, pixel, torneio"
          className="mt-1 min-h-11 w-full rounded-sm border-2 border-line bg-paper px-3 text-ink placeholder:text-ink-soft"
        />

        <p role="status" aria-live="polite" className="mt-2 text-sm text-ink-soft">
          {results.length === THEMES.length && !query.trim()
            ? `${THEMES.length} temas disponíveis.`
            : results.length === 0
              ? "Nenhum tema encontrado."
              : `${results.length} de ${THEMES.length} temas.`}
        </p>

        {results.length === 0 ? (
          <div className="mt-3 rounded-sm border-2 border-dashed border-line bg-surface px-4 py-6">
            <p className="font-semibold">Nenhum tema corresponde a “{query}”.</p>
            <button
              type="button"
              onClick={() => setQuery("")}
              className="mt-3 min-h-11 rounded-sm border-2 border-line px-4 font-semibold hover:bg-surface-strong active:translate-y-px"
            >
              Limpar busca
            </button>
          </div>
        ) : (
          <fieldset className="mt-3 min-w-0 border-0 p-0">
            <legend className="sr-only">Temas</legend>
            <ul className="grid gap-3 sm:grid-cols-2">
              {results.map((t) => {
                const checked = theme === t.id;
                return (
                  <li key={t.id}>
                    <label
                      className={`flex h-full cursor-pointer flex-col gap-2 rounded-sm border-2 border-line bg-surface p-3 hover:bg-surface-strong has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent ${checked ? "ring-4 ring-accent" : ""}`}
                    >
                      <input
                        type="radio"
                        name="theme"
                        value={t.id}
                        checked={checked}
                        onChange={() => setTheme(t.id)}
                        className="sr-only"
                      />
                      <span
                        aria-hidden
                        className="grid h-14 grid-cols-[1fr_auto] items-center gap-2 rounded-sm border border-black/30 p-2"
                        style={{ background: t.swatch.bg }}
                      >
                        <span className="h-full rounded-sm" style={{ background: t.swatch.light }} />
                        <span className="grid h-full w-14 grid-cols-2 overflow-hidden rounded-[2px]">
                          <span className="flex items-center justify-center p-0.5" style={{ background: t.swatch.light }}>
                            <PieceIcon type="q" color="w" pieceSet={t.defaultPieceSet} />
                          </span>
                          <span className="flex items-center justify-center p-0.5" style={{ background: t.swatch.dark }}>
                            <PieceIcon type="n" color="b" pieceSet={t.defaultPieceSet} />
                          </span>
                          <span style={{ background: t.swatch.dark }} />
                          <span style={{ background: t.swatch.light }} />
                        </span>
                      </span>
                      <span className="flex items-center justify-between gap-2 font-display text-lg font-bold">
                        {t.name}
                        {checked && <span className="text-sm font-sans font-semibold">Em uso</span>}
                      </span>
                      <span className="text-sm text-ink-soft">{t.description}</span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </fieldset>
        )}
      </section>
    </div>
  );
}
