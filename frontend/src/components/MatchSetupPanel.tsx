import { useId, useState } from "react";
import type { Color } from "chess.js";
import {
  DEFAULT_BOT_ELO,
  ELO_PRESETS,
  ELO_STEP,
  MAX_BOT_ELO,
  MIN_BOT_ELO,
  clampBotElo,
  type BotDifficulty,
} from "../chess/bot/types";
import { buildRoomInviteUrl } from "../chess/multiplayer/types";
import { COLOR_NAME } from "../chess/pieces";
import {
  CATEGORY_LABELS,
  TIME_CONTROL_PRESETS,
  type TimeControlCategory,
} from "../chess/timeControl";
import type { MatchConfig, MatchMode, RoomState, SideChoice } from "../chess/useChessGame";

interface MatchSetupPanelProps {
  open: boolean;
  config: MatchConfig;
  playerColor: Color;
  roomState?: RoomState;
  initialRoomCode?: string;
  onChange: (patch: Partial<MatchConfig>) => void;
  onStart: () => void;
  onCreateRoom?: () => void;
  onJoinRoom?: (codeOrLink: string) => void;
  onLeaveRoom?: () => void;
}

const MODES: { value: MatchMode; label: string }[] = [
  { value: "bot", label: "Contra o bot" },
  { value: "local", label: "2 jogadores" },
  { value: "online", label: "Sala privada" },
];

const SIDES: { value: SideChoice; label: string }[] = [
  { value: "w", label: "Brancas" },
  { value: "b", label: "Pretas" },
  { value: "random", label: "Aleatório" },
];

const TIME_CATEGORIES: TimeControlCategory[] = ["untimed", "bullet", "blitz", "rapid"];

function formatDifficulty(difficulty: BotDifficulty): string {
  return difficulty.mode === "max" ? "Máximo" : `${difficulty.elo} Elo`;
}

const optionLabelBase =
  "flex min-h-11 items-center justify-center rounded-sm border-2 border-line px-2 py-1.5 text-center text-sm font-semibold select-none has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent active:translate-y-px";

const optionActive = "bg-accent text-accent-ink underline decoration-2 underline-offset-4";
const optionIdle = "bg-paper text-ink hover:bg-surface-strong";

export default function MatchSetupPanel({
  open,
  config,
  playerColor,
  roomState,
  initialRoomCode = "",
  onChange,
  onStart,
  onCreateRoom,
  onJoinRoom,
  onLeaveRoom,
}: MatchSetupPanelProps) {
  const sliderId = useId();
  const joinInputId = useId();
  const [joinInput, setJoinInput] = useState(initialRoomCode);
  const [copiedType, setCopiedType] = useState<"code" | "link" | null>(null);
  const [lastElo, setLastElo] = useState<number>(
    config.difficulty.mode === "elo" ? config.difficulty.elo : DEFAULT_BOT_ELO,
  );
  if (config.difficulty.mode === "elo" && config.difficulty.elo !== lastElo) {
    setLastElo(config.difficulty.elo);
  }

  const timeSuffix =
    config.timeControl.category !== "untimed" ? ` (${config.timeControl.label})` : "";

  if (!open) {
    const summary =
      config.mode === "online"
        ? `Sala privada${roomState?.code ? ` ${roomState.code}` : ""}${timeSuffix}, você joga de ${COLOR_NAME[playerColor]}.`
        : config.mode === "local"
          ? `2 jogadores no mesmo dispositivo${timeSuffix}.`
          : config.coachMode
            ? `Bot treinador Stockfish (${formatDifficulty(config.difficulty)})${timeSuffix}, você joga de ${COLOR_NAME[playerColor]}.`
            : `Contra Stockfish (${formatDifficulty(config.difficulty)})${timeSuffix}, você joga de ${COLOR_NAME[playerColor]}.`;

    return (
      <div className="rounded-sm border-2 border-line bg-surface px-3 py-2 text-sm font-semibold">
        {summary}
      </div>
    );
  }

  const sliderValue =
    config.difficulty.mode === "elo" ? config.difficulty.elo : lastElo;

  const isRoomPending =
    config.mode === "online" &&
    roomState != null &&
    (roomState.status === "creating" ||
      roomState.status === "waiting" ||
      roomState.status === "joining");

  const handleCopy = (value: string, type: "code" | "link") => {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(value).catch(() => {});
    }
    setCopiedType(type);
    window.setTimeout(() => setCopiedType((cur) => (cur === type ? null : cur)), 2000);
  };

  return (
    <section
      aria-labelledby="setup-title"
      className="@container grid gap-3 rounded-sm border-2 border-line bg-surface p-3 sm:p-4"
    >
      <h2 id="setup-title" className="font-display text-lg font-bold">
        Configurar partida
      </h2>

      <fieldset className="min-w-0 border-0 p-0">
        <legend className="text-sm font-semibold">Modo de jogo</legend>
        <div className="mt-1.5 grid grid-cols-1 gap-2 @[18rem]:grid-cols-3">
          {MODES.map((m) => {
            const active = config.mode === m.value;
            return (
              <label
                key={m.value}
                className={`${optionLabelBase} ${active ? optionActive : optionIdle}`}
              >
                <input
                  type="radio"
                  name="match-mode"
                  value={m.value}
                  checked={active}
                  onChange={() => onChange({ mode: m.value })}
                  className="sr-only"
                />
                {m.label}
              </label>
            );
          })}
        </div>
      </fieldset>

      <fieldset className="min-w-0 border-0 p-0">
        <legend className="text-sm font-semibold">Controle de tempo</legend>
        <div className="mt-1.5 grid gap-2">
          {TIME_CATEGORIES.map((category) => {
            const presets = TIME_CONTROL_PRESETS.filter((tc) => tc.category === category);
            return (
              <div key={category} className="grid gap-1">
                {category !== "untimed" && (
                  <span className="text-xs font-semibold text-ink-soft">
                    {CATEGORY_LABELS[category]}
                  </span>
                )}
                <div
                  className={`grid gap-1.5 ${
                    presets.length === 1
                      ? "grid-cols-1"
                      : presets.length === 2
                        ? "grid-cols-2"
                        : "grid-cols-3"
                  }`}
                >
                  {presets.map((tc) => {
                    const active = config.timeControl.id === tc.id;
                    return (
                      <button
                        key={tc.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => onChange({ timeControl: tc })}
                        className={`min-h-10 rounded-sm border-2 border-line px-2 py-1 text-xs font-semibold active:translate-y-px ${
                          active ? optionActive : optionIdle
                        }`}
                      >
                        {tc.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </fieldset>

      {(config.mode === "bot" || config.mode === "online") && (
        <fieldset className="min-w-0 border-0 p-0">
          <legend className="text-sm font-semibold">Jogar com</legend>
          <div className="mt-1.5 grid grid-cols-1 gap-2 @[18rem]:grid-cols-3">
            {SIDES.map((s) => {
              const active = config.sideChoice === s.value;
              return (
                <label
                  key={s.value}
                  className={`${optionLabelBase} ${active ? optionActive : optionIdle}`}
                >
                  <input
                    type="radio"
                    name="side-choice"
                    value={s.value}
                    checked={active}
                    onChange={() => onChange({ sideChoice: s.value })}
                    className="sr-only"
                  />
                  {s.label}
                </label>
              );
            })}
          </div>
        </fieldset>
      )}

      {config.mode === "bot" && (
        <>
          <div className="grid gap-1.5">
            <label htmlFor={sliderId} className="text-sm font-semibold">
              Força do Stockfish: {formatDifficulty(config.difficulty)}
            </label>
            <input
              id={sliderId}
              type="range"
              min={MIN_BOT_ELO}
              max={MAX_BOT_ELO}
              step={ELO_STEP}
              value={sliderValue}
              onChange={(e) => {
                const nextElo = clampBotElo(Number(e.target.value) || DEFAULT_BOT_ELO);
                onChange({ difficulty: { mode: "elo", elo: nextElo } });
              }}
              className="min-h-11 w-full accent-accent"
            />
            <div className="grid grid-cols-2 gap-2 @[20rem]:grid-cols-4">
              {ELO_PRESETS.map((elo) => {
                const active =
                  config.difficulty.mode === "elo" && config.difficulty.elo === elo;
                return (
                  <button
                    key={elo}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onChange({ difficulty: { mode: "elo", elo } })}
                    className={`min-h-11 rounded-sm border-2 border-line px-2 py-1.5 text-sm font-semibold active:translate-y-px ${
                      active ? optionActive : optionIdle
                    }`}
                  >
                    {elo}
                  </button>
                );
              })}
              <button
                type="button"
                aria-pressed={config.difficulty.mode === "max"}
                onClick={() => onChange({ difficulty: { mode: "max" } })}
                className={`min-h-11 rounded-sm border-2 border-line px-2 py-1.5 text-sm font-semibold active:translate-y-px ${
                  config.difficulty.mode === "max" ? optionActive : optionIdle
                }`}
              >
                Máximo
              </button>
            </div>
          </div>

          <div className="grid gap-1 rounded-sm border-2 border-line bg-paper p-2.5">
            <button
              type="button"
              role="switch"
              aria-checked={config.coachMode}
              onClick={() => onChange({ coachMode: !config.coachMode })}
              className={`flex min-h-11 w-full items-center justify-between gap-2 rounded-sm border-2 border-line px-3 py-1.5 text-left text-sm font-semibold active:translate-y-px ${
                config.coachMode ? optionActive : "bg-surface text-ink hover:bg-surface-strong"
              }`}
            >
              <span>Jogar contra o bot treinador</span>
              <span className="shrink-0 text-xs">
                {config.coachMode ? "Ativo" : "Desativado"}
              </span>
            </button>
            <p className="px-0.5 text-xs text-ink-soft">
              Avalia cada lance ao vivo com selos, barra de avaliação e dicas táticas curtas.
            </p>
          </div>
        </>
      )}

      {config.mode === "online" ? (
        <div className="grid gap-3 rounded-sm border-2 border-line bg-paper p-3">
          {roomState?.status === "error" && roomState.error && (
            <p
              role="alert"
              className="rounded-sm border-2 border-line bg-surface px-3 py-2 text-xs font-semibold"
            >
              {roomState.error}
            </p>
          )}

          {isRoomPending && roomState?.code ? (
            <div className="grid gap-2.5">
              <p className="text-sm font-semibold">
                {roomState.role === "host"
                  ? "Sala criada! Compartilhe o código ou link com seu oponente:"
                  : `Conectando à sala ${roomState.code}...`}
              </p>

              {roomState.role === "host" && (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-sm border-2 border-line bg-surface px-3 py-2">
                    <span className="font-mono text-lg font-bold tracking-widest">
                      {roomState.code}
                    </span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => handleCopy(roomState.code!, "code")}
                        className="min-h-10 rounded-sm border-2 border-line bg-paper px-2.5 py-1 text-xs font-semibold hover:bg-surface-strong active:translate-y-px"
                      >
                        {copiedType === "code" ? "Copiado!" : "Copiar código"}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleCopy(buildRoomInviteUrl(roomState.code!), "link")
                        }
                        className="min-h-10 rounded-sm border-2 border-line bg-paper px-2.5 py-1 text-xs font-semibold hover:bg-surface-strong active:translate-y-px"
                      >
                        {copiedType === "link" ? "Link copiado!" : "Copiar link"}
                      </button>
                    </div>
                  </div>
                  <p className="text-xs text-ink-soft">
                    {roomState.status === "creating"
                      ? "Preparando sala..."
                      : "Aguardando oponente entrar..."}
                  </p>
                </>
              )}

              <button
                type="button"
                onClick={onLeaveRoom}
                className="min-h-11 w-full rounded-sm border-2 border-line bg-surface px-4 text-sm font-semibold hover:bg-surface-strong active:translate-y-px"
              >
                Cancelar
              </button>
            </div>
          ) : (
            <div className="grid gap-3">
              <button
                type="button"
                onClick={onCreateRoom ?? onStart}
                className="min-h-11 w-full rounded-sm border-2 border-line bg-accent px-4 font-semibold text-accent-ink hover:opacity-95 active:translate-y-px"
              >
                Criar sala privada
              </button>

              <div className="grid gap-1.5 border-t border-line pt-2.5">
                <label htmlFor={joinInputId} className="text-xs font-semibold text-ink-soft">
                  Ou entre com um código ou link de convite
                </label>
                <div className="flex gap-2">
                  <input
                    id={joinInputId}
                    type="text"
                    value={joinInput}
                    onChange={(e) => setJoinInput(e.target.value)}
                    placeholder="Ex.: ABC123"
                    className="min-h-11 min-w-0 flex-1 rounded-sm border-2 border-line bg-surface px-3 py-1.5 font-mono text-sm uppercase"
                  />
                  <button
                    type="button"
                    onClick={() => onJoinRoom?.(joinInput)}
                    disabled={!joinInput.trim()}
                    className="min-h-11 shrink-0 rounded-sm border-2 border-line bg-surface px-4 text-sm font-semibold hover:bg-surface-strong active:translate-y-px disabled:opacity-50"
                  >
                    Entrar
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      ) : (
        <button
          type="button"
          onClick={onStart}
          className="min-h-11 w-full rounded-sm border-2 border-line bg-accent px-4 font-semibold text-accent-ink hover:opacity-95 active:translate-y-px"
        >
          Iniciar partida
        </button>
      )}
    </section>
  );
}
