import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { Chess } from "chess.js";
import { describe, expect, it } from "vitest";
import {
  createStockfishEngine,
  movetimeForDifficulty,
  parseUciBestMove,
} from "./stockfishEngine";
import { clampBotElo, type UciTransport } from "./types";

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

describe("bot engine helpers", () => {
  it("clamps Elo to [400, 3190] rounded to step 10 and scales movetime", () => {
    expect(clampBotElo(200)).toBe(400);
    expect(clampBotElo(900)).toBe(900);
    expect(clampBotElo(3500)).toBe(3190);
    expect(clampBotElo(1704)).toBe(1700);
    expect(clampBotElo(1706)).toBe(1710);
    expect(movetimeForDifficulty({ mode: "elo", elo: 400 })).toBe(80);
    expect(movetimeForDifficulty({ mode: "elo", elo: 1320 })).toBe(350);
    expect(movetimeForDifficulty({ mode: "elo", elo: 3190 })).toBe(800);
    expect(movetimeForDifficulty({ mode: "max" })).toBe(800);
  });

  it("parses UCI bestmove including promotions and returns null for (none)", () => {
    expect(parseUciBestMove("bestmove e2e4 ponder e7e5")).toEqual({ from: "e2", to: "e4" });
    expect(parseUciBestMove("bestmove a7a8q")).toEqual({
      from: "a7",
      to: "a8",
      promotion: "q",
    });
    expect(parseUciBestMove("bestmove g2h1n")).toEqual({
      from: "g2",
      to: "h1",
      promotion: "n",
    });
    expect(parseUciBestMove("bestmove (none)")).toBeNull();
    expect(parseUciBestMove("info depth 8 score cp 24")).toBeNull();
  });
});

describe("StockfishEngine UCI state machine", () => {
  const startFen = new Chess().fen();

  it("lazily creates transport, performs UCI handshake, sets Elo options, and resolves bestmove", async () => {
    let created = 0;
    let transport!: FakeUciTransport;
    const engine = createStockfishEngine(() => {
      created += 1;
      transport = new FakeUciTransport();
      return transport;
    });

    expect(created).toBe(0);

    const promise = engine.chooseMove({
      fen: startFen,
      difficulty: { mode: "elo", elo: 1700 },
      movetimeMs: 400,
    });

    expect(created).toBe(1);
    expect(transport.sent).toEqual(["uci"]);

    transport.emit("id name Stockfish 19");
    transport.emit("uciok");

    expect(transport.sent).toEqual([
      "uci",
      "setoption name Skill Level value 20",
      "setoption name UCI_LimitStrength value true",
      "setoption name UCI_Elo value 1700",
      "setoption name MultiPV value 1",
      "isready",
    ]);

    transport.emit("readyok");

    expect(transport.sent).toEqual([
      "uci",
      "setoption name Skill Level value 20",
      "setoption name UCI_LimitStrength value true",
      "setoption name UCI_Elo value 1700",
      "setoption name MultiPV value 1",
      "isready",
      `position fen ${startFen}`,
      "go movetime 400",
    ]);

    transport.emit("bestmove e2e4 ponder e7e5");

    await expect(promise).resolves.toEqual({ from: "e2", to: "e4" });
    engine.dispose();
    expect(transport.terminated).toBe(true);
  });

  it("disables UCI_LimitStrength when difficulty is max", async () => {
    let transport!: FakeUciTransport;
    const engine = createStockfishEngine(() => {
      transport = new FakeUciTransport();
      return transport;
    });

    const promise = engine.chooseMove({
      fen: startFen,
      difficulty: { mode: "max" },
      movetimeMs: 500,
    });

    transport.emit("uciok");
    expect(transport.sent).toContain("setoption name UCI_LimitStrength value false");
    expect(transport.sent.some((cmd) => cmd.includes("UCI_Elo"))).toBe(false);

    transport.emit("readyok");
    transport.emit("bestmove d2d4");

    await expect(promise).resolves.toEqual({ from: "d2", to: "d4" });
    engine.dispose();
  });

  it("drains stale bestmove after stop before dispatching the next search", async () => {
    let transport!: FakeUciTransport;
    const engine = createStockfishEngine(() => {
      transport = new FakeUciTransport();
      return transport;
    });

    const abort1 = new AbortController();
    const first = engine.chooseMove({
      fen: startFen,
      difficulty: { mode: "elo", elo: 1350 },
      signal: abort1.signal,
      movetimeMs: 400,
    });

    transport.emit("uciok");
    transport.emit("readyok");

    abort1.abort();
    expect(transport.sent[transport.sent.length - 1]).toBe("stop");
    await expect(first).rejects.toThrow(/abort|cancel/i);

    engine.newGame();
    const afterE4 = new Chess();
    afterE4.move("e4");
    const secondFen = afterE4.fen();

    const second = engine.chooseMove({
      fen: secondFen,
      difficulty: { mode: "elo", elo: 2200 },
      movetimeMs: 450,
    });

    expect(transport.sent.some((c) => c.includes(secondFen))).toBe(false);

    transport.emit("bestmove e2e4");

    expect(transport.sent).toContain("ucinewgame");
    expect(transport.sent).toContain("setoption name UCI_Elo value 2200");
    transport.emit("readyok");

    expect(transport.sent[transport.sent.length - 2]).toBe(`position fen ${secondFen}`);
    expect(transport.sent[transport.sent.length - 1]).toBe("go movetime 450");

    transport.emit("bestmove e7e5");
    await expect(second).resolves.toEqual({ from: "e7", to: "e5" });
    engine.dispose();
  });

  it("rejects cleanly on bestmove (none) or illegal move for the position", async () => {
    let transport!: FakeUciTransport;
    const engine = createStockfishEngine(() => {
      transport = new FakeUciTransport();
      return transport;
    });

    const matedFen = "rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3";
    const p1 = engine.chooseMove({
      fen: matedFen,
      difficulty: { mode: "elo", elo: 1700 },
    });
    transport.emit("uciok");
    transport.emit("readyok");
    transport.emit("bestmove (none)");
    await expect(p1).rejects.toThrow();

    const p2 = engine.chooseMove({
      fen: startFen,
      difficulty: { mode: "elo", elo: 1700 },
    });
    transport.emit("readyok");
    transport.emit("bestmove e7e5");
    await expect(p2).rejects.toThrow(/illegal|inválido/i);
    engine.dispose();
  });

  it("rejects malformed FEN immediately without stalling subsequent valid searches", async () => {
    let transport!: FakeUciTransport;
    const engine = createStockfishEngine(() => {
      transport = new FakeUciTransport();
      return transport;
    });

    await expect(
      engine.chooseMove({
        fen: "not-a-valid-fen",
        difficulty: { mode: "elo", elo: 1700 },
      }),
    ).rejects.toThrow();

    const next = engine.chooseMove({
      fen: startFen,
      difficulty: { mode: "elo", elo: 1700 },
      movetimeMs: 400,
    });
    transport.emit("uciok");
    transport.emit("readyok");
    transport.emit("bestmove e2e4");
    await expect(next).resolves.toEqual({ from: "e2", to: "e4" });
    engine.dispose();
  });

  it("recovers by spawning a fresh transport after a transport error", async () => {
    const transports: FakeUciTransport[] = [];
    const engine = createStockfishEngine(() => {
      const t = new FakeUciTransport();
      transports.push(t);
      return t;
    });

    const p1 = engine.chooseMove({
      fen: startFen,
      difficulty: { mode: "elo", elo: 1700 },
    });
    transports[0].emitError(new Error("Worker crashed"));
    await expect(p1).rejects.toThrow("Worker crashed");
    expect(transports[0].terminated).toBe(true);

    const p2 = engine.chooseMove({
      fen: startFen,
      difficulty: { mode: "elo", elo: 1700 },
    });
    expect(transports).toHaveLength(2);
    transports[1].emit("uciok");
    transports[1].emit("readyok");
    transports[1].emit("bestmove g1f3");
    await expect(p2).resolves.toEqual({ from: "g1", to: "f3" });
    engine.dispose();
  });
});

describe("StockfishEngine real WASM integration", () => {
  it(
    "computes legal opening, check evasion, promotion, and mate-in-1 moves",
    async () => {
      const engine = createStockfishEngine(createNodeStockfishTransport);
      try {
        const game = new Chess();
        const opening = await engine.chooseMove({
          fen: game.fen(),
          difficulty: { mode: "elo", elo: 1320 },
          movetimeMs: 120,
        });
        expect(game.move(opening)).toBeTruthy();

        const checkEvasionFen = "7k/8/8/8/8/8/6q1/7K w - - 0 1";
        const evasion = await engine.chooseMove({
          fen: checkEvasionFen,
          difficulty: { mode: "elo", elo: 1700 },
          movetimeMs: 120,
        });
        expect(evasion).toEqual({ from: "h1", to: "g2" });

        const promoFen = "2k5/P7/2K5/8/8/8/8/8 w - - 0 1";
        const promoGame = new Chess(promoFen);
        const promoMove = await engine.chooseMove({
          fen: promoFen,
          difficulty: { mode: "max" },
          movetimeMs: 120,
        });
        expect(promoMove.from).toBe("a7");
        expect(promoMove.to).toBe("a8");
        expect(["q", "r"]).toContain(promoMove.promotion);
        expect(promoGame.move(promoMove)).toBeTruthy();
        expect(promoGame.isCheckmate()).toBe(true);

        const mateIn1Fen = "6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1";
        const mateMove = await engine.chooseMove({
          fen: mateIn1Fen,
          difficulty: { mode: "max" },
          movetimeMs: 120,
        });
        expect(mateMove).toEqual({ from: "d1", to: "d8" });
      } finally {
        engine.dispose();
      }
    },
    20000,
  );

  it(
    "demonstrates higher playing strength at max than at 1320 Elo",
    async () => {
      const strong = createStockfishEngine(createNodeStockfishTransport);
      const weak = createStockfishEngine(createNodeStockfishTransport);
      try {
        let strongScore = 0;
        const games = 2;
        for (let g = 0; g < games; g++) {
          strong.newGame();
          weak.newGame();
          const chess = new Chess();
          const strongColor = g % 2 === 0 ? "w" : "b";
          let plies = 0;
          while (!chess.isGameOver() && plies < 140) {
            const isStrongTurn = chess.turn() === strongColor;
            const move = await (isStrongTurn ? strong : weak).chooseMove({
              fen: chess.fen(),
              difficulty: isStrongTurn ? { mode: "max" } : { mode: "elo", elo: 1320 },
              movetimeMs: 25,
            });
            chess.move(move);
            plies += 1;
          }
          if (chess.isCheckmate()) {
            const winner = chess.turn() === "w" ? "b" : "w";
            if (winner === strongColor) strongScore += 1;
          } else {
            strongScore += 0.5;
          }
        }
        expect(strongScore).toBeGreaterThanOrEqual(1.5);
      } finally {
        strong.dispose();
        weak.dispose();
      }
    },
    30000,
  );
});
