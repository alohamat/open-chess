import { Chess, type Square } from "chess.js";
import type { PromotionPiece } from "../useChessGame";
import {
  MAX_BOT_ELO,
  MIN_BOT_ELO,
  STOCKFISH_NATIVE_MIN_ELO,
  clampBotElo,
  type BotDifficulty,
  type BotEngine,
  type ChooseMoveRequest,
  type UciMove,
  type UciTransport,
} from "./types";

const MIN_MOVETIME_MS = 350;
const MAX_MOVETIME_MS = 800;
const LOW_ELO_MULTIPV = 6;
const PROMO_SET = new Set<PromotionPiece>(["q", "r", "b", "n"]);

function isLowEloDifficulty(difficulty: BotDifficulty): boolean {
  return difficulty.mode === "elo" && clampBotElo(difficulty.elo) < STOCKFISH_NATIVE_MIN_ELO;
}

export function movetimeForDifficulty(difficulty: BotDifficulty): number {
  if (difficulty.mode === "max") return MAX_MOVETIME_MS;
  const elo = clampBotElo(difficulty.elo);
  if (elo < STOCKFISH_NATIVE_MIN_ELO) {
    const lowRatio = (elo - MIN_BOT_ELO) / (STOCKFISH_NATIVE_MIN_ELO - MIN_BOT_ELO);
    return Math.round(80 + lowRatio * 170);
  }
  const ratio = (elo - STOCKFISH_NATIVE_MIN_ELO) / (MAX_BOT_ELO - STOCKFISH_NATIVE_MIN_ELO);
  return Math.round(MIN_MOVETIME_MS + ratio * (MAX_MOVETIME_MS - MIN_MOVETIME_MS));
}

function parseUciMoveToken(token: string): UciMove | null {
  const match = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/.exec(token);
  if (!match) return null;
  const from = match[1] as Square;
  const to = match[2] as Square;
  const promo = match[3] as PromotionPiece | undefined;
  if (promo && PROMO_SET.has(promo)) {
    return { from, to, promotion: promo };
  }
  return { from, to };
}

export function parseUciBestMove(line: string): UciMove | null {
  const match = /^bestmove\s+(\S+)(?:\s|$)/.exec(line.trim());
  return match ? parseUciMoveToken(match[1]) : null;
}

function parseMultiPvInfo(line: string): { pvIndex: number; move: UciMove } | null {
  const pvMatch = /\bmultipv\s+(\d+)\b/.exec(line);
  const moveMatch = /\bpv\s+([a-h][1-8][a-h][1-8][qrbn]?)(?:\s|$)/.exec(line);
  if (!pvMatch || !moveMatch) return null;
  const move = parseUciMoveToken(moveMatch[1]);
  if (!move) return null;
  return { pvIndex: Number(pvMatch[1]), move };
}

function pickLowEloMove(
  elo: number,
  candidates: Map<number, UciMove>,
  fallback: UciMove,
  fen: string,
  rng: () => number = Math.random,
): UciMove {
  if (elo <= 800) {
    const blunderChance = (1 - (elo - MIN_BOT_ELO) / (800 - MIN_BOT_ELO)) * 0.25;
    if (rng() < blunderChance) {
      const legal = new Chess(fen).moves({ verbose: true });
      if (legal.length > 0) {
        const picked = legal[Math.floor(rng() * legal.length)];
        return {
          from: picked.from,
          to: picked.to,
          ...(picked.promotion ? { promotion: picked.promotion as PromotionPiece } : {}),
        };
      }
    }
  }

  if (candidates.size <= 1) return fallback;
  const sorted = [...candidates.entries()].sort((a, b) => a[0] - b[0]).map(([, m]) => m);
  const t = (elo - MIN_BOT_ELO) / (STOCKFISH_NATIVE_MIN_ELO - MIN_BOT_ELO);
  const decay = 0.25 + t * 1.4;
  const weights = sorted.map((_, idx) => Math.exp(-idx * decay));
  const total = weights.reduce((acc, w) => acc + w, 0);
  let r = rng() * total;
  for (let i = 0; i < sorted.length; i++) {
    r -= weights[i];
    if (r <= 0) return sorted[i];
  }
  return sorted[0];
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
  multiPvCandidates: Map<number, UciMove>;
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
      transport.postMessage("setoption name MultiPV value 1");
    } else if (isLowEloDifficulty(job.req.difficulty)) {
      transport.postMessage("setoption name UCI_LimitStrength value false");
      transport.postMessage("setoption name Skill Level value 0");
      transport.postMessage(`setoption name MultiPV value ${LOW_ELO_MULTIPV}`);
    } else {
      const elo = clampBotElo(job.req.difficulty.elo);
      transport.postMessage("setoption name Skill Level value 20");
      transport.postMessage("setoption name UCI_LimitStrength value true");
      transport.postMessage(`setoption name UCI_Elo value ${elo}`);
      transport.postMessage("setoption name MultiPV value 1");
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
        if (
          activeJob.req.difficulty.mode === "elo" &&
          isLowEloDifficulty(activeJob.req.difficulty)
        ) {
          const depth = clampBotElo(activeJob.req.difficulty.elo) <= 750 ? 1 : 2;
          transport.postMessage(`go depth ${depth} movetime ${ms}`);
        } else {
          transport.postMessage(`go movetime ${ms}`);
        }
        phase = "searching";
        continue;
      }

      if (phase === "searching" && activeJob && line.startsWith("info ")) {
        if (
          activeJob.req.difficulty.mode === "elo" &&
          isLowEloDifficulty(activeJob.req.difficulty)
        ) {
          const parsed = parseMultiPvInfo(line);
          if (parsed) {
            activeJob.multiPvCandidates.set(parsed.pvIndex, parsed.move);
          }
        }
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
            const bestMove = parseUciBestMove(line);
            const move =
              bestMove &&
              job.req.difficulty.mode === "elo" &&
              isLowEloDifficulty(job.req.difficulty)
                ? pickLowEloMove(
                    clampBotElo(job.req.difficulty.elo),
                    job.multiPvCandidates,
                    bestMove,
                    job.req.fen,
                  )
                : bestMove;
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
          multiPvCandidates: new Map(),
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
