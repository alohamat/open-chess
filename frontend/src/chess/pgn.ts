import { Chess, type Color, type Move } from "chess.js";
import { formatTimeControlPgnHeader, type TimeControl } from "./timeControl";
import type { GameStatus, MatchConfig } from "./useChessGame";

export interface ParsedPgnGame {
  history: Move[];
  fens: string[];
  headers: Record<string, string>;
  white: string;
  black: string;
  result: string;
  event: string | null;
}

export function parsePgnGame(rawPgn: string): ParsedPgnGame {
  const trimmed = rawPgn.trim();
  if (!trimmed) {
    throw new Error("Cole ou selecione um arquivo PGN antes de importar.");
  }

  const chess = new Chess();
  try {
    chess.loadPgn(trimmed, { strict: false });
  } catch {
    throw new Error("PGN inválido. Verifique a notação dos lances e tente novamente.");
  }

  const history = chess.history({ verbose: true });
  if (history.length === 0) {
    throw new Error("O PGN não contém lances válidos para revisar.");
  }

  const fens = [history[0].before, ...history.map((m) => m.after)];
  const headers = chess.getHeaders();

  return {
    history,
    fens,
    headers,
    white: headers.White?.trim() || "Brancas",
    black: headers.Black?.trim() || "Pretas",
    result: headers.Result?.trim() || "*",
    event: headers.Event?.trim() || null,
  };
}

export interface BuildPgnParams {
  history: Move[];
  initialFen?: string;
  status?: GameStatus;
  config?: MatchConfig;
  playerColor?: Color;
  timeControl?: TimeControl;
  headers?: Record<string, string>;
}

function resolvePgnResult(status?: GameStatus): string {
  if (!status || status.kind === "playing") return "*";
  if (status.kind === "draw") return "1/2-1/2";
  return status.winner === "w" ? "1-0" : "0-1";
}

function formatPgnDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}.${m}.${d}`;
}

export function buildMatchPgn({
  history,
  initialFen,
  status,
  config,
  playerColor = "w",
  timeControl,
  headers,
}: BuildPgnParams): string {
  const chess = initialFen ? new Chess(initialFen) : new Chess();
  for (const move of history) {
    chess.move({ from: move.from, to: move.to, promotion: move.promotion });
  }

  const defaultWhite =
    config?.mode === "bot"
      ? playerColor === "w"
        ? "Jogador"
        : config.coachMode
          ? "Bot treinador"
          : "Stockfish"
      : config?.mode === "online"
        ? playerColor === "w"
          ? "Você"
          : "Oponente"
        : "Brancas";
  const defaultBlack =
    config?.mode === "bot"
      ? playerColor === "b"
        ? "Jogador"
        : config.coachMode
          ? "Bot treinador"
          : "Stockfish"
        : config?.mode === "online"
          ? playerColor === "b"
            ? "Você"
            : "Oponente"
          : "Pretas";

  const result = headers?.Result || resolvePgnResult(status);
  chess.setHeader("Event", headers?.Event || "Partida open-chess");
  chess.setHeader("Site", headers?.Site || "open-chess");
  chess.setHeader("Date", headers?.Date || formatPgnDate(new Date()));
  chess.setHeader("White", headers?.White || defaultWhite);
  chess.setHeader("Black", headers?.Black || defaultBlack);
  chess.setHeader("Result", result);

  const tcHeader =
    headers?.TimeControl ||
    (timeControl ? formatTimeControlPgnHeader(timeControl) : null) ||
    (config?.timeControl ? formatTimeControlPgnHeader(config.timeControl) : null);
  if (tcHeader) {
    chess.setHeader("TimeControl", tcHeader);
  }

  return chess.pgn();
}

export function downloadPgnFile(pgn: string, filename = "partida-open-chess.pgn"): void {
  const blob = new Blob([pgn], { type: "application/x-chess-pgn;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
