import { Chess, type Color, type Square } from "chess.js";
import { createWorkerTransport, parseUciBestMove } from "../bot/stockfishEngine";
import type { UciMove, UciTransport } from "../bot/types";
import type { PromotionPiece } from "../useChessGame";
import type { AnalysisEngine, EvaluateRequest, PositionEvaluation, PvLine } from "./types";

export const DEFAULT_ANALYSIS_MOVETIME_MS = 260;
export const DEFAULT_MAX_CACHE_ENTRIES = 500;
const PROMO_SET = new Set<PromotionPiece>(["q", "r", "b", "n"]);

export interface AnalysisEngineOptions {
  maxCacheEntries?: number;
}

export function normalizeFenKey(fen: string): string {
  const parts = fen.trim().split(/\s+/);
  return parts.slice(0, 4).join(" ");
}

function parseUciCoordinateMove(token: string): UciMove | null {
  const m = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/.exec(token);
  if (!m) return null;
  const from = m[1] as Square;
  const to = m[2] as Square;
  const promo = m[3] as PromotionPiece | undefined;
  if (promo && PROMO_SET.has(promo)) {
    return { from, to, promotion: promo };
  }
  return { from, to };
}

function uciKey(move: UciMove | null | undefined): string {
  if (!move) return "";
  return `${move.from}${move.to}${move.promotion ?? ""}`;
}

export function parseUciInfoLine(rawLine: string, turn: Color): PvLine | null {
  const line = rawLine.trim();
  if (!line.startsWith("info ")) return null;
  // Aspiration fail-high / fail-low lines report incomplete bounds rather than true PV scores.
  if (/\b(?:upperbound|lowerbound)\b/.test(line)) return null;

  const depthMatch = /\bdepth\s+(\d+)\b/.exec(line);
  const scoreMatch = /\bscore\s+(cp|mate)\s+(-?\d+)\b/.exec(line);
  if (!depthMatch || !scoreMatch) return null;

  const depth = Number(depthMatch[1]);
  const multipvMatch = /\bmultipv\s+(\d+)\b/.exec(line);
  const multipv = multipvMatch ? Number(multipvMatch[1]) : 1;

  const sign = turn === "w" ? 1 : -1;
  const rawScore = Number(scoreMatch[2]);
  const signedScore = rawScore === 0 ? 0 : rawScore * sign;
  const cpWhite = scoreMatch[1] === "cp" ? signedScore : null;
  const mateWhite = scoreMatch[1] === "mate" ? signedScore : null;

  const pv: UciMove[] = [];
  const pvMatch = /\bpv\s+(.+)$/.exec(line);
  if (pvMatch) {
    for (const tok of pvMatch[1].trim().split(/\s+/)) {
      const parsed = parseUciCoordinateMove(tok);
      if (!parsed) break;
      pv.push(parsed);
    }
  }

  return {
    multipv,
    depth,
    cpWhite,
    mateWhite,
    pv,
  };
}

function createAbortError(): Error {
  const err = new Error("Análise cancelada.");
  err.name = "AbortError";
  return err;
}

interface EvalJob {
  req: EvaluateRequest;
  fenKey: string;
  turn: Color;
  multiPv: 1 | 2;
  legalRootCount: number;
  linesByDepth: Map<number, Map<number, PvLine>>;
  linesByRoot: Map<string, PvLine>;
  resolve: (ev: PositionEvaluation) => void;
  reject: (err: Error) => void;
  cleanupAbort: () => void;
}

function pvRootKey(line: PvLine): string {
  const first = line.pv[0];
  if (!first) return `slot:${line.multipv}`;
  return uciKey(first);
}

type EnginePhase = "idle" | "waiting_uciok" | "waiting_readyok" | "searching" | "draining_stop";

interface CacheEntry {
  multiPv: 1 | 2;
  depth: number;
  evaluation: PositionEvaluation;
}

export function createAnalysisEngine(
  createTransport: () => UciTransport = createWorkerTransport,
  options?: AnalysisEngineOptions,
): AnalysisEngine {
  const maxCacheEntries = Math.max(
    0,
    Math.floor(options?.maxCacheEntries ?? DEFAULT_MAX_CACHE_ENTRIES),
  );
  let transport: UciTransport | null = null;
  let unbindMessage: (() => void) | null = null;
  let unbindError: (() => void) | null = null;
  let uciReady = false;
  let configuredMultiPv: number | null = null;
  let phase: EnginePhase = "idle";
  let activeJob: EvalJob | null = null;
  const queue: EvalJob[] = [];
  const cache = new Map<string, CacheEntry>();

  const canUseCached = (
    entry: CacheEntry | undefined,
    multiPv: 1 | 2,
    requestedDepth: number | undefined,
  ): entry is CacheEntry => {
    if (!entry || entry.multiPv < multiPv) return false;
    if (requestedDepth !== undefined && entry.depth < requestedDepth) return false;
    return true;
  };

  const getUsableCached = (
    fenKey: string,
    multiPv: 1 | 2,
    requestedDepth: number | undefined,
  ): CacheEntry | undefined => {
    const entry = cache.get(fenKey);
    if (!canUseCached(entry, multiPv, requestedDepth)) return undefined;
    // Refresh recency for LRU eviction.
    cache.delete(fenKey);
    cache.set(fenKey, entry);
    return entry;
  };

  const setCached = (fenKey: string, entry: CacheEntry) => {
    if (maxCacheEntries <= 0) return;
    if (cache.has(fenKey)) {
      cache.delete(fenKey);
    }
    cache.set(fenKey, entry);
    while (cache.size > maxCacheEntries) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey === undefined) break;
      cache.delete(oldestKey);
    }
  };

  const teardownTransport = () => {
    unbindMessage?.();
    unbindError?.();
    unbindMessage = null;
    unbindError = null;
    transport?.terminate();
    transport = null;
    uciReady = false;
    configuredMultiPv = null;
    phase = "idle";
  };

  const sendOptionsAndReady = (job: EvalJob) => {
    if (!transport) return;
    if (configuredMultiPv === null) {
      transport.postMessage("setoption name UCI_LimitStrength value false");
    }
    if (configuredMultiPv !== job.multiPv) {
      transport.postMessage(`setoption name MultiPV value ${job.multiPv}`);
      configuredMultiPv = job.multiPv;
    }
    transport.postMessage("isready");
    phase = "waiting_readyok";
  };

  const selectConsistentLines = (job: EvalJob, parsedBest: UciMove | null): PvLine[] => {
    const targetLines = Math.min(job.multiPv, Math.max(1, job.legalRootCount));
    const depthsDesc = [...job.linesByDepth.keys()].sort((a, b) => b - a);

    let chosen: PvLine[] = [];
    let chosenDepth = -1;

    for (const d of depthsDesc) {
      const slotMap = job.linesByDepth.get(d)!;
      if (slotMap.size >= targetLines) {
        chosen = [...slotMap.values()].sort((a, b) => a.multipv - b.multipv);
        chosenDepth = d;
        break;
      }
    }

    if (chosen.length === 0 && depthsDesc.length > 0) {
      const latestMap = job.linesByDepth.get(depthsDesc[0])!;
      chosen = [...latestMap.values()].sort((a, b) => a.multipv - b.multipv);
      chosenDepth = depthsDesc[0];
    }

    // If a partial deeper iteration updated multipv 1 for the chosen best move, adopt its deeper score cleanly.
    if (depthsDesc.length > 0 && depthsDesc[0] > chosenDepth) {
      const partialTop = job.linesByDepth.get(depthsDesc[0])?.get(1);
      if (partialTop) {
        const partialRoot = pvRootKey(partialTop);
        if (!parsedBest || partialRoot === uciKey(parsedBest)) {
          const second = chosen.find((l) => pvRootKey(l) !== partialRoot);
          chosen = second ? [partialTop, { ...second, multipv: 2 }] : [partialTop];
        }
      }
    }

    if (chosen.length === 0 && job.linesByRoot.size > 0) {
      chosen = [...job.linesByRoot.values()]
        .sort((a, b) => b.depth - a.depth || a.multipv - b.multipv)
        .slice(0, job.multiPv);
    }

    // Ensure bestMove aligns with line 1 if Stockfish chose a root present in linesByRoot.
    const bestKey = uciKey(parsedBest);
    if (bestKey && chosen[0] && pvRootKey(chosen[0]) !== bestKey) {
      const matchingRoot = job.linesByRoot.get(bestKey);
      if (matchingRoot && matchingRoot.depth >= chosen[0].depth - 1) {
        const others = chosen.filter((l) => pvRootKey(l) !== bestKey);
        chosen = [matchingRoot, ...others].slice(0, job.multiPv);
      }
    }

    return chosen.slice(0, job.multiPv).map((line, idx) => ({ ...line, multipv: idx + 1 }));
  };

  const finalizeEvaluation = (job: EvalJob, bestMoveLine: string): PositionEvaluation => {
    const rawBest = parseUciBestMove(bestMoveLine);
    const sortedLines = selectConsistentLines(job, rawBest);
    const parsedBest = rawBest ?? sortedLines[0]?.pv[0] ?? null;
    const topLine = sortedLines[0];

    const evaluation: PositionEvaluation = {
      fenKey: job.fenKey,
      turn: job.turn,
      terminal: null,
      winner: null,
      bestMove: parsedBest,
      cpWhite: topLine ? topLine.cpWhite : 0,
      mateWhite: topLine ? topLine.mateWhite : null,
      lines: sortedLines,
    };

    const achievedDepth = topLine ? topLine.depth : (job.req.depth ?? 0);
    const existing = cache.get(job.fenKey);
    if (
      !existing ||
      job.multiPv > existing.multiPv ||
      (job.multiPv === existing.multiPv && achievedDepth >= existing.depth)
    ) {
      setCached(job.fenKey, { multiPv: job.multiPv, depth: achievedDepth, evaluation });
    }
    return evaluation;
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
        transport.postMessage(`position fen ${activeJob.req.fen}`);
        const reqDepth = activeJob.req.depth;
        const reqMs = activeJob.req.movetimeMs;
        if (reqDepth !== undefined && reqMs !== undefined) {
          transport.postMessage(`go depth ${reqDepth} movetime ${reqMs}`);
        } else if (reqDepth !== undefined) {
          transport.postMessage(`go depth ${reqDepth}`);
        } else {
          transport.postMessage(`go movetime ${reqMs ?? DEFAULT_ANALYSIS_MOVETIME_MS}`);
        }
        phase = "searching";
        continue;
      }

      if (phase === "searching" && activeJob && line.startsWith("info ")) {
        const parsed = parseUciInfoLine(line, activeJob.turn);
        if (parsed && parsed.multipv <= activeJob.multiPv) {
          let atDepth = activeJob.linesByDepth.get(parsed.depth);
          if (!atDepth) {
            atDepth = new Map();
            activeJob.linesByDepth.set(parsed.depth, atDepth);
          }
          atDepth.set(parsed.multipv, parsed);

          const rootKey = pvRootKey(parsed);
          const prev = activeJob.linesByRoot.get(rootKey);
          if (!prev || parsed.depth >= prev.depth) {
            activeJob.linesByRoot.set(rootKey, parsed);
          }
        }
        continue;
      }

      if (line.startsWith("bestmove")) {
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
            const evaluation = finalizeEvaluation(job, line);
            job.resolve(evaluation);
          }
          pump();
        }
      }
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
    const cached = getUsableCached(next.fenKey, next.multiPv, next.req.depth);
    if (cached) {
      next.cleanupAbort();
      next.resolve(cached.evaluation);
      pump();
      return;
    }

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

  const abortJob = (job: EvalJob) => {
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
    evaluatePosition(req: EvaluateRequest): Promise<PositionEvaluation> {
      if (req.signal?.aborted) {
        return Promise.reject(createAbortError());
      }
      let validator: Chess;
      try {
        validator = new Chess(req.fen);
      } catch {
        return Promise.reject(new Error("Posição FEN inválida para análise."));
      }

      const fenKey = normalizeFenKey(req.fen);
      const turn = validator.turn();
      const multiPv: 1 | 2 = req.multiPv ?? 2;

      if (validator.isCheckmate()) {
        const winner: Color = turn === "w" ? "b" : "w";
        return Promise.resolve({
          fenKey,
          turn,
          terminal: "checkmate",
          winner,
          bestMove: null,
          cpWhite: null,
          mateWhite: 0,
          lines: [],
        });
      }

      if (validator.isDraw()) {
        return Promise.resolve({
          fenKey,
          turn,
          terminal: "draw",
          winner: null,
          bestMove: null,
          cpWhite: 0,
          mateWhite: null,
          lines: [],
        });
      }

      const cached = getUsableCached(fenKey, multiPv, req.depth);
      if (cached) {
        return Promise.resolve(cached.evaluation);
      }

      const legalRootCount = validator.moves().length;

      return new Promise<PositionEvaluation>((resolve, reject) => {
        const job: EvalJob = {
          req,
          fenKey,
          turn,
          multiPv,
          legalRootCount,
          linesByDepth: new Map(),
          linesByRoot: new Map(),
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

    clearCache() {
      cache.clear();
    },

    dispose() {
      while (queue.length > 0) {
        const queued = queue.shift()!;
        queued.cleanupAbort();
        queued.reject(createAbortError());
      }
      if (activeJob) {
        abortJob(activeJob);
      }
      teardownTransport();
    },
  };
}
