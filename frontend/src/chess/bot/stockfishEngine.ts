import { Chess, type Square } from "chess.js";
import type { PromotionPiece } from "../useChessGame";
import {
  MAX_BOT_ELO,
  MIN_BOT_ELO,
  clampBotElo,
  type BotDifficulty,
  type BotEngine,
  type ChooseMoveRequest,
  type UciMove,
  type UciTransport,
} from "./types";

const MIN_MOVETIME_MS = 350;
const MAX_MOVETIME_MS = 800;
const PROMO_SET = new Set<PromotionPiece>(["q", "r", "b", "n"]);

export function movetimeForDifficulty(difficulty: BotDifficulty): number {
  if (difficulty.mode === "max") return MAX_MOVETIME_MS;
  const elo = clampBotElo(difficulty.elo);
  const ratio = (elo - MIN_BOT_ELO) / (MAX_BOT_ELO - MIN_BOT_ELO);
  return Math.round(MIN_MOVETIME_MS + ratio * (MAX_MOVETIME_MS - MIN_MOVETIME_MS));
}

export function parseUciBestMove(line: string): UciMove | null {
  const match = /^bestmove\s+([a-h][1-8])([a-h][1-8])([qrbn])?(?:\s|$)/.exec(line.trim());
  if (!match) return null;
  const from = match[1] as Square;
  const to = match[2] as Square;
  const promo = match[3] as PromotionPiece | undefined;
  if (promo && PROMO_SET.has(promo)) {
    return { from, to, promotion: promo };
  }
  return { from, to };
}

export function createWorkerTransport(workerUrl?: string): UciTransport {
  const url = workerUrl ?? `${import.meta.env.BASE_URL}stockfish/stockfish-19-lite-single.js`;
  const worker = new Worker(url);
  const msgListeners = new Set<(line: string) => void>();
  const errListeners = new Set<(err: Error) => void>();

  worker.onmessage = (ev: MessageEvent<unknown>) => {
    const text = typeof ev.data === "string" ? ev.data : String(ev.data ?? "");
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      for (const fn of msgListeners) fn(trimmed);
    }
  };

  worker.onerror = (ev: ErrorEvent) => {
    const err = new Error(ev.message || "Falha ao executar o Worker do Stockfish.");
    for (const fn of errListeners) fn(err);
  };

  return {
    postMessage(command: string) {
      worker.postMessage(command);
    },
    onMessage(listener: (line: string) => void) {
      msgListeners.add(listener);
      return () => msgListeners.delete(listener);
    },
    onError(listener: (err: Error) => void) {
      errListeners.add(listener);
      return () => errListeners.delete(listener);
    },
    terminate() {
      msgListeners.clear();
      errListeners.clear();
      worker.terminate();
    },
  };
}

interface SearchJob {
  req: ChooseMoveRequest;
  resolve: (move: UciMove) => void;
  reject: (err: Error) => void;
  cleanupAbort: () => void;
}

type EnginePhase = "idle" | "waiting_uciok" | "waiting_readyok" | "searching" | "draining_stop";

function createAbortError(): Error {
  const err = new Error("Busca cancelada.");
  err.name = "AbortError";
  return err;
}

export function createStockfishEngine(
  createTransport: () => UciTransport = createWorkerTransport,
): BotEngine {
  let transport: UciTransport | null = null;
  let unbindMessage: (() => void) | null = null;
  let unbindError: (() => void) | null = null;
  let uciReady = false;
  let pendingNewGame = false;
  let phase: EnginePhase = "idle";
  let activeJob: SearchJob | null = null;
  const queue: SearchJob[] = [];

  const teardownTransport = () => {
    unbindMessage?.();
    unbindError?.();
    unbindMessage = null;
    unbindError = null;
    transport?.terminate();
    transport = null;
    uciReady = false;
    phase = "idle";
  };

  const sendOptionsAndReady = (job: SearchJob) => {
    if (!transport) return;
    if (pendingNewGame) {
      transport.postMessage("ucinewgame");
      pendingNewGame = false;
    }
    if (job.req.difficulty.mode === "max") {
      transport.postMessage("setoption name UCI_LimitStrength value false");
    } else {
      const elo = clampBotElo(job.req.difficulty.elo);
      transport.postMessage("setoption name UCI_LimitStrength value true");
      transport.postMessage(`setoption name UCI_Elo value ${elo}`);
    }
    transport.postMessage("isready");
    phase = "waiting_readyok";
  };

  const handleLine = (rawLine: string) => {
    for (const part of rawLine.split(/\r?\n/)) {
      const line = part.trim();
      if (!line) continue;

      if (line.startsWith("info string CRITICAL ERROR")) {
        handleTransportError(new Error(line));
        return;
      }

      if (line === "uciok" && phase === "waiting_uciok") {
        uciReady = true;
        if (activeJob) {
          sendOptionsAndReady(activeJob);
        } else {
          phase = "idle";
          pump();
        }
        continue;
      }

      if (line === "readyok" && phase === "waiting_readyok") {
        if (!activeJob || !transport) {
          phase = "idle";
          pump();
          continue;
        }
        const ms = activeJob.req.movetimeMs ?? movetimeForDifficulty(activeJob.req.difficulty);
        transport.postMessage(`position fen ${activeJob.req.fen}`);
        transport.postMessage(`go movetime ${ms}`);
        phase = "searching";
        continue;
      }

      if (line.startsWith("bestmove")) {
        // Stockfish still emits bestmove for an aborted search after receiving stop; drain it first.
        if (phase === "draining_stop") {
          phase = "idle";
          pump();
          continue;
        }
        if (phase === "searching") {
          const job = activeJob;
          activeJob = null;
          phase = "idle";
          if (job) {
            job.cleanupAbort();
            const move = parseUciBestMove(line);
            if (!move) {
              job.reject(new Error("Stockfish não retornou lance legal para esta posição."));
            } else {
              const validator = new Chess(job.req.fen);
              const isLegal = validator
                .moves({ verbose: true })
                .some(
                  (m) =>
                    m.from === move.from &&
                    m.to === move.to &&
                    (m.promotion ?? undefined) === move.promotion,
                );
              if (!isLegal) {
                job.reject(new Error(`Lance inválido retornado pelo Stockfish: ${line}`));
              } else {
                job.resolve(move);
              }
            }
          }
          pump();
        }
      }
    }
  };

  const handleTransportError = (err: Error) => {
    teardownTransport();
    const current = activeJob;
    activeJob = null;
    if (current) {
      current.cleanupAbort();
      current.reject(err);
    }
    while (queue.length > 0) {
      const queued = queue.shift()!;
      queued.cleanupAbort();
      queued.reject(err);
    }
  };

  const ensureTransport = () => {
    if (transport) return;
    transport = createTransport();
    unbindMessage = transport.onMessage(handleLine);
    unbindError = transport.onError ? transport.onError(handleTransportError) : null;
  };

  const pump = () => {
    if (phase !== "idle" || activeJob !== null || queue.length === 0) return;
    const next = queue.shift()!;
    activeJob = next;
    try {
      ensureTransport();
      if (!uciReady) {
        phase = "waiting_uciok";
        transport!.postMessage("uci");
      } else {
        sendOptionsAndReady(next);
      }
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e));
      handleTransportError(err);
    }
  };

  const abortJob = (job: SearchJob) => {
    const idx = queue.indexOf(job);
    if (idx !== -1) {
      queue.splice(idx, 1);
      job.cleanupAbort();
      job.reject(createAbortError());
      return;
    }
    if (activeJob === job) {
      activeJob = null;
      job.cleanupAbort();
      if (phase === "searching" && transport) {
        transport.postMessage("stop");
        phase = "draining_stop";
      }
      job.reject(createAbortError());
    }
  };

  return {
    chooseMove(req: ChooseMoveRequest): Promise<UciMove> {
      if (req.signal?.aborted) {
        return Promise.reject(createAbortError());
      }
      try {
        new Chess(req.fen);
      } catch {
        return Promise.reject(new Error("Posição FEN inválida."));
      }
      return new Promise<UciMove>((resolve, reject) => {
        const job: SearchJob = {
          req,
          resolve,
          reject,
          cleanupAbort: () => {},
        };
        if (req.signal) {
          const onAbort = () => abortJob(job);
          req.signal.addEventListener("abort", onAbort, { once: true });
          job.cleanupAbort = () => req.signal?.removeEventListener("abort", onAbort);
        }
        queue.push(job);
        pump();
      });
    },

    newGame() {
      pendingNewGame = true;
    },

    cancel() {
      while (queue.length > 0) {
        const queued = queue.shift()!;
        queued.cleanupAbort();
        queued.reject(createAbortError());
      }
      if (activeJob) {
        abortJob(activeJob);
      }
    },

    dispose() {
      this.cancel();
      teardownTransport();
    },
  };
}
