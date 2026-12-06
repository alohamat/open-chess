import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { Chess } from "chess.js";
import { describe, expect, it } from "vitest";
import type { UciTransport } from "../bot/types";
import {
  createAnalysisEngine,
  normalizeFenKey,
  parseUciInfoLine,
} from "./analysisEngine";

const require = createRequire(import.meta.url);

class FakeUciTransport implements UciTransport {
  readonly sent: string[] = [];
  terminated = false;
  private listeners = new Set<(line: string) => void>();
  private errorListeners = new Set<(err: Error) => void>();

  postMessage(command: string): void {
    this.sent.push(command);
  }
  onMessage(listener: (line: string) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  onError(listener: (err: Error) => void): () => void {
    this.errorListeners.add(listener);
    return () => this.errorListeners.delete(listener);
  }
  emit(line: string): void {
    for (const fn of this.listeners) fn(line);
  }
  emitError(err: Error): void {
    for (const fn of this.errorListeners) fn(err);
  }
  terminate(): void {
    this.terminated = true;
  }
}

function createNodeStockfishTransport(): UciTransport {
  const listeners = new Set<(line: string) => void>();
  const stockfishPkg = require("stockfish") as { findEngine: (flavor: string) => string };
  const enginePath = stockfishPkg.findEngine("lite-single");
  const child = spawn(process.execPath, [enginePath], { stdio: "pipe" });
  let buffer = "";

  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (line.trim()) {
        for (const fn of listeners) fn(line.trim());
      }
    }
  });

  return {
    postMessage(cmd: string) {
      child.stdin.write(`${cmd}\n`);
    },
    onMessage(listener: (line: string) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    onError(listener: (err: Error) => void) {
      const onExit = (code: number | null) => {
        if (code !== null && code !== 0) {
          listener(new Error(`Stockfish exited with code ${code}`));
        }
      };
      child.on("exit", onExit);
      return () => child.off("exit", onExit);
    },
    terminate() {
      listeners.clear();
      child.kill();
    },
  };
}

describe("AnalysisEngine helpers", () => {
  it("normalizes FEN keys to the 4 positional fields", () => {
    expect(
      normalizeFenKey("rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1"),
    ).toBe("rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3");
  });

  it("parses UCI info lines, normalizing cp and mate scores to White's perspective and ignoring bounds/currmove noise", () => {
    const whiteLine = parseUciInfoLine(
      "info depth 14 seldepth 20 multipv 1 score cp 42 nodes 50000 pv e2e4 e7e5 g1f3",
      "w",
    );
    expect(whiteLine).toEqual({
      multipv: 1,
      depth: 14,
      cpWhite: 42,
      mateWhite: null,
      pv: [
        { from: "e2", to: "e4" },
        { from: "e7", to: "e5" },
        { from: "g1", to: "f3" },
      ],
    });

    // Black to move with score cp +150 means Black is ahead -> cpWhite = -150
    const blackAhead = parseUciInfoLine(
      "info depth 12 multipv 2 score cp 150 pv d7d5 e4d5 a7a8q",
      "b",
    );
    expect(blackAhead).toEqual({
      multipv: 2,
      depth: 12,
      cpWhite: -150,
      mateWhite: null,
      pv: [
        { from: "d7", to: "d5" },
        { from: "e4", to: "d5" },
        { from: "a7", to: "a8", promotion: "q" },
      ],
    });

    // Black to move with score mate 2 means Black mates in 2 -> mateWhite = -2
    const blackMates = parseUciInfoLine("info depth 18 multipv 1 score mate 2 pv d8h4 g2g3", "b");
    expect(blackMates?.mateWhite).toBe(-2);

    // Black to move with score mate -3 means White mates in 3 -> mateWhite = +3
    const whiteMatesOnBlackTurn = parseUciInfoLine(
      "info depth 18 multipv 1 score mate -3 pv g8h8 d1d8",
      "b",
    );
    expect(whiteMatesOnBlackTurn?.mateWhite).toBe(3);

    // Ignore aspiration bound lines and currmove progress lines
    expect(
      parseUciInfoLine("info depth 12 multipv 1 score cp 80 upperbound pv e2e4", "w"),
    ).toBeNull();
    expect(parseUciInfoLine("info depth 10 currmove e2e4 currmovenumber 1", "w")).toBeNull();

    // Zero score on Black's turn normalizes to +0, never -0
    const blackZero = parseUciInfoLine("info depth 10 multipv 1 score cp 0 pv e7e5", "b");
    expect(Object.is(blackZero?.cpWhite, 0)).toBe(true);
  });
});

describe("createAnalysisEngine UCI state machine & caching", () => {
  it("short-circuits terminal checkmate and stalemate FENs without spawning a Worker", async () => {
    let spawned = 0;
    const engine = createAnalysisEngine(() => {
      spawned += 1;
      return new FakeUciTransport();
    });

    // Fool's mate: White is checkmated -> winner is Black ("b")
    const whiteMatedFen = "rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3";
    const matedEval = await engine.evaluatePosition({ fen: whiteMatedFen });
    expect(spawned).toBe(0);
    expect(matedEval.terminal).toBe("checkmate");
    expect(matedEval.winner).toBe("b");
    expect(matedEval.bestMove).toBeNull();

    // Stalemate -> draw, cpWhite: 0
    const stalemateFen = "7k/5Q2/6K1/8/8/8/8/8 b - - 0 1";
    const drawEval = await engine.evaluatePosition({ fen: stalemateFen });
    expect(spawned).toBe(0);
    expect(drawEval.terminal).toBe("draw");
    expect(drawEval.winner).toBeNull();
    expect(drawEval.cpWhite).toBe(0);
  });

  it("evaluates MultiPV 2 at full strength, caches by normalized FEN, and drains aborted searches cleanly", async () => {
    let transport!: FakeUciTransport;
    const engine = createAnalysisEngine(() => {
      transport = new FakeUciTransport();
      return transport;
    });

    const startFen = new Chess().fen();
    const p1 = engine.evaluatePosition({ fen: startFen, movetimeMs: 120, multiPv: 2 });

    expect(transport.sent).toEqual(["uci"]);
    transport.emit("uciok");
    expect(transport.sent).toContain("setoption name UCI_LimitStrength value false");
    expect(transport.sent).toContain("setoption name MultiPV value 2");
    expect(transport.sent).toContain("isready");

    transport.emit("readyok");
    expect(transport.sent[transport.sent.length - 2]).toBe(`position fen ${startFen}`);
    expect(transport.sent[transport.sent.length - 1]).toBe("go movetime 120");

    transport.emit("info depth 10 multipv 1 score cp 32 pv e2e4 e7e5");
    transport.emit("info depth 10 multipv 2 score cp 24 pv d2d4 d7d5");
    transport.emit("info depth 12 multipv 1 score cp 38 pv e2e4 c7c5");
    transport.emit("info depth 12 multipv 2 score cp 26 pv d2d4 g8f6");
    transport.emit("bestmove e2e4 ponder c7c5");

    const res1 = await p1;
    expect(res1.bestMove).toEqual({ from: "e2", to: "e4" });
    expect(res1.cpWhite).toBe(38);
    expect(res1.lines).toHaveLength(2);
    expect(res1.lines[0].cpWhite).toBe(38);
    expect(res1.lines[1].cpWhite).toBe(26);

    // Same 4-field FEN with different move counters hits cache without posting to Worker
    const sentCount = transport.sent.length;
    const cachedFen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 4 3";
    const resCached = await engine.evaluatePosition({ fen: cachedFen, multiPv: 2 });
    expect(transport.sent).toHaveLength(sentCount);
    expect(resCached.cpWhite).toBe(38);

    // Abort mid-search and ensure next search waits for stale bestmove drain
    const afterE4 = new Chess();
    afterE4.move("e4");
    const abortCtrl = new AbortController();
    const abortedPromise = engine.evaluatePosition({
      fen: afterE4.fen(),
      movetimeMs: 150,
      signal: abortCtrl.signal,
    });
    transport.emit("readyok");
    abortCtrl.abort();
    expect(transport.sent[transport.sent.length - 1]).toBe("stop");
    await expect(abortedPromise).rejects.toThrow(/abort|cancel/i);

    afterE4.move("e5");
    const nextPromise = engine.evaluatePosition({ fen: afterE4.fen(), movetimeMs: 100 });
    // Drain stale bestmove from aborted search
    transport.emit("bestmove e7e5");
    transport.emit("readyok");
    transport.emit("info depth 11 multipv 1 score cp 30 pv g1f3 b8c6");
    transport.emit("bestmove g1f3");
    const resNext = await nextPromise;
    expect(resNext.bestMove).toEqual({ from: "g1", to: "f3" });

    // Depth-based search sends "go depth N" and bypasses movetime-only cache when deeper depth requested
    const depthPromise = engine.evaluatePosition({ fen: startFen, depth: 16, multiPv: 2 });
    transport.emit("readyok");
    expect(transport.sent[transport.sent.length - 2]).toBe(`position fen ${startFen}`);
    expect(transport.sent[transport.sent.length - 1]).toBe("go depth 16");
    transport.emit("info depth 16 multipv 1 score cp 44 pv d2d4 d7d5");
    transport.emit("info depth 16 multipv 2 score cp 35 pv e2e4 e7e5");
    transport.emit("bestmove d2d4");
    const resDepth = await depthPromise;
    expect(resDepth.cpWhite).toBe(44);
    expect(resDepth.bestMove).toEqual({ from: "d2", to: "d4" });

    engine.dispose();
    expect(transport.terminated).toBe(true);
  });

  it("prevents duplicate root moves in lines[0] and lines[1] when movetime stops mid-depth", async () => {
    let transport!: FakeUciTransport;
    const engine = createAnalysisEngine(() => {
      transport = new FakeUciTransport();
      return transport;
    });

    const startFen = new Chess().fen();
    const p = engine.evaluatePosition({ fen: startFen, movetimeMs: 150, multiPv: 2 });
    transport.emit("uciok");
    transport.emit("readyok");
    transport.emit("info depth 11 multipv 1 score cp 20 pv e2e4 e7e5");
    transport.emit("info depth 11 multipv 2 score cp 15 pv d2d4 d7d5");
    transport.emit("info depth 12 multipv 1 score cp 180 pv d2d4 d7d5");
    transport.emit("bestmove d2d4");

    const res = await p;
    expect(res.lines[0].pv[0]).toEqual({ from: "d2", to: "d4" });
    expect(res.lines[1].pv[0]).toEqual({ from: "e2", to: "e4" });
    engine.dispose();
  });

  it("bounds the FEN evaluation cache with LRU eviction (#30)", async () => {
    let transport!: FakeUciTransport;
    const engine = createAnalysisEngine(
      () => {
        transport = new FakeUciTransport();
        return transport;
      },
      { maxCacheEntries: 2 },
    );

    const gA = new Chess();
    const fenA = gA.fen();
    gA.move("e4");
    const fenB = gA.fen();
    gA.move("e5");
    const fenC = gA.fen();

    const evalWithFake = async (fen: string, best: string, cp: number, isFirst = false) => {
      const promise = engine.evaluatePosition({ fen, movetimeMs: 80, multiPv: 1 });
      if (isFirst) transport.emit("uciok");
      transport.emit("readyok");
      transport.emit(`info depth 10 multipv 1 score cp ${cp} pv ${best}`);
      transport.emit(`bestmove ${best}`);
      return promise;
    };

    // Fill cache with A and B
    await evalWithFake(fenA, "e2e4", 30, true);
    await evalWithFake(fenB, "e7e5", 20);

    // Touch A to make it most-recently-used (cache order: [B, A])
    const sentBeforeHitA = transport.sent.length;
    const hitA = await engine.evaluatePosition({ fen: fenA, multiPv: 1 });
    expect(hitA.cpWhite).toBe(30);
    expect(transport.sent).toHaveLength(sentBeforeHitA);

    // Insert C -> evicts least-recently-used entry B (cache order: [A, C])
    await evalWithFake(fenC, "g1f3", 25);

    // A must still be cached (no new UCI commands)
    const sentBeforeSecondHitA = transport.sent.length;
    const hitA2 = await engine.evaluatePosition({ fen: fenA, multiPv: 1 });
    expect(hitA2.cpWhite).toBe(30);
    expect(transport.sent).toHaveLength(sentBeforeSecondHitA);

    // B was evicted -> must trigger a fresh UCI evaluation
    const sentBeforeReEvalB = transport.sent.length;
    const reEvalB = await evalWithFake(fenB, "c7c5", 15);
    expect(transport.sent.length).toBeGreaterThan(sentBeforeReEvalB);
    expect(reEvalB.cpWhite).toBe(-15);

    engine.dispose();
  });
});

describe("AnalysisEngine real Stockfish WASM integration", () => {
  it(
    "evaluates White mate-in-1 (+1) and Black mate-in-1 (-1) accurately with MultiPV 2",
    async () => {
      const engine = createAnalysisEngine(createNodeStockfishTransport);
      try {
        const whiteMateIn1 = "6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1";
        const wEval = await engine.evaluatePosition({
          fen: whiteMateIn1,
          movetimeMs: 120,
          multiPv: 2,
        });
        expect(wEval.bestMove).toEqual({ from: "d1", to: "d8" });
        expect(wEval.mateWhite).toBe(1);
        expect(wEval.lines.length).toBeGreaterThanOrEqual(2);

        const blackMateIn1 = "3r2k1/5ppp/8/8/8/8/5PPP/6K1 b - - 0 1";
        const bEval = await engine.evaluatePosition({
          fen: blackMateIn1,
          movetimeMs: 120,
          multiPv: 2,
        });
        expect(bEval.bestMove).toEqual({ from: "d8", to: "d1" });
        expect(bEval.mateWhite).toBe(-1);
      } finally {
        engine.dispose();
      }
    },
    20000,
  );
});
