import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BotEngine, ChooseMoveRequest, UciMove } from "./bot/types";
import { findTimeControlById } from "./timeControl";
import { CURRENT_MATCH_STORAGE_KEY, useChessGame } from "./useChessGame";

interface PendingCall {
  req: ChooseMoveRequest;
  resolve: (move: UciMove) => void;
  reject: (err: Error) => void;
  aborted: boolean;
}

class ControllableBotEngine implements BotEngine {
  readonly calls: PendingCall[] = [];
  newGameCount = 0;
  cancelCount = 0;
  disposed = false;

  chooseMove(req: ChooseMoveRequest): Promise<UciMove> {
    return new Promise<UciMove>((resolve, reject) => {
      const call: PendingCall = { req, resolve, reject, aborted: false };
      req.signal?.addEventListener(
        "abort",
        () => {
          call.aborted = true;
          const err = new Error("Busca cancelada.");
          err.name = "AbortError";
          reject(err);
        },
        { once: true },
      );
      this.calls.push(call);
    });
  }

  newGame(): void {
    this.newGameCount += 1;
  }

  cancel(): void {
    this.cancelCount += 1;
  }

  dispose(): void {
    this.disposed = true;
  }
}

afterEach(() => {
  vi.useRealTimers();
});

describe("useChessGame bot lifecycle (#10)", () => {
  it("starts match on direct White board move, locks board while bot thinks, and applies bot reply", async () => {
    const engine = new ControllableBotEngine();
    const { result, unmount } = renderHook(() =>
      useChessGame({ engineFactory: () => engine, minBotMoveMs: 0 }),
    );

    expect(result.current.setupOpen).toBe(true);
    expect(result.current.matchStarted).toBe(false);
    expect(result.current.config).toMatchObject({
      mode: "bot",
      sideChoice: "w",
      difficulty: { mode: "elo", elo: 1700 },
      coachMode: false,
    });
    expect(result.current.canPlayerMove).toBe(true);
    expect(result.current.canUndo).toBe(false);
    expect(result.current.canResign).toBe(false);

    act(() => {
      expect(result.current.tryMove("e2", "e4")).toBe(true);
    });

    expect(result.current.setupOpen).toBe(false);
    expect(result.current.matchStarted).toBe(true);
    expect(result.current.botStatus).toBe("loading");
    expect(result.current.canPlayerMove).toBe(false);
    expect(engine.calls).toHaveLength(1);

    // Human cannot move Black pieces while bot is computing
    act(() => {
      expect(result.current.tryMove("e7", "e5")).toBe(false);
    });

    await act(async () => {
      engine.calls[0].resolve({ from: "e7", to: "e5" });
    });

    expect(result.current.history.map((m) => m.san)).toEqual(["e4", "e5"]);
    expect(result.current.botStatus).toBe("idle");
    expect(result.current.canPlayerMove).toBe(true);
    expect(result.current.turn).toBe("w");

    unmount();
    expect(engine.disposed).toBe(true);
  });

  it("auto-flips board and triggers move 1 when starting as Black via random choice", async () => {
    const engine = new ControllableBotEngine();
    const { result } = renderHook(() =>
      useChessGame({
        engineFactory: () => engine,
        minBotMoveMs: 0,
        randomColor: () => "b",
      }),
    );

    act(() => {
      result.current.setConfig({ sideChoice: "random" });
    });

    // Must click Iniciar partida before moving when side is random or Black
    expect(result.current.canPlayerMove).toBe(false);

    act(() => {
      result.current.startMatch();
    });

    expect(result.current.playerColor).toBe("b");
    expect(result.current.flipped).toBe(true);
    expect(result.current.setupOpen).toBe(false);
    expect(result.current.canPlayerMove).toBe(false);
    expect(engine.calls).toHaveLength(1);

    await act(async () => {
      engine.calls[0].resolve({ from: "d2", to: "d4" });
    });

    expect(result.current.history.map((m) => m.san)).toEqual(["d4"]);
    expect(result.current.turn).toBe("b");
    expect(result.current.canPlayerMove).toBe(true);
    // Review Focus #4: Black has made 0 moves so far -> undo must be disabled!
    expect(result.current.canUndo).toBe(false);
    act(() => {
      result.current.undo();
    });
    expect(result.current.history).toHaveLength(1);
  });

  it("rewinds 2 plies on human turn and 1 ply + aborts search while bot is thinking", async () => {
    const engine = new ControllableBotEngine();
    const { result } = renderHook(() =>
      useChessGame({ engineFactory: () => engine, minBotMoveMs: 0 }),
    );

    act(() => {
      result.current.startMatch();
      result.current.tryMove("e2", "e4");
    });

    // Undo while bot is thinking -> cancels search and rewinds 1. e4
    expect(result.current.canUndo).toBe(true);
    act(() => {
      result.current.undo();
    });
    expect(engine.calls[0].aborted).toBe(true);
    expect(result.current.history).toHaveLength(0);
    expect(result.current.botStatus).toBe("idle");
    expect(result.current.turn).toBe("w");

    // Now play 1. e4 e5 and undo on White's turn -> rewinds both plies without retriggering bot
    act(() => {
      result.current.tryMove("e2", "e4");
    });
    await act(async () => {
      engine.calls[1].resolve({ from: "e7", to: "e5" });
    });
    expect(result.current.history).toHaveLength(2);
    expect(result.current.botStatus).toBe("idle");

    act(() => {
      result.current.undo();
    });
    expect(result.current.history).toHaveLength(0);
    expect(result.current.turn).toBe("w");
    expect(engine.calls).toHaveLength(2);
  });

  it("discards queued bot move if match is reset or resigned during 300ms pacing window (Review Focus #3)", async () => {
    vi.useFakeTimers();
    const engine = new ControllableBotEngine();
    const { result } = renderHook(() =>
      useChessGame({ engineFactory: () => engine, minBotMoveMs: 300 }),
    );

    act(() => {
      result.current.startMatch();
      result.current.tryMove("e2", "e4");
    });

    // Engine resolves immediately at t=0ms; 300ms pacing timer is still pending
    await act(async () => {
      engine.calls[0].resolve({ from: "e7", to: "e5" });
    });
    expect(result.current.history.map((m) => m.san)).toEqual(["e4"]);

    // At t=150ms, user clicks Nova partida (openSetup)
    act(() => {
      vi.advanceTimersByTime(150);
      result.current.openSetup();
    });

    // Advance past 300ms -> stale e7e5 must NOT apply
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(result.current.setupOpen).toBe(true);
    expect(result.current.botStatus).toBe("idle");
    expect(result.current.history).toHaveLength(0);
  });

  it("handles resignation in both bot and local modes, canceling pending bot calculation", () => {
    const engine = new ControllableBotEngine();
    const { result } = renderHook(() =>
      useChessGame({ engineFactory: () => engine, minBotMoveMs: 0 }),
    );

    act(() => {
      result.current.startMatch();
      result.current.tryMove("e2", "e4");
    });
    expect(result.current.canResign).toBe(true);

    act(() => {
      result.current.resign();
    });
    expect(engine.calls[0].aborted).toBe(true);
    expect(result.current.status).toEqual({ kind: "resigned", winner: "b" });
    expect(result.current.canPlayerMove).toBe(false);
    expect(result.current.canResign).toBe(false);

    // Local mode resignation awards win to opponent of side to move
    act(() => {
      result.current.startMatch({ mode: "local" });
      result.current.tryMove("d2", "d4");
    });
    expect(result.current.turn).toBe("b");
    act(() => {
      result.current.resign();
    });
    expect(result.current.status).toEqual({ kind: "resigned", winner: "w" });
  });

  it("surfaces engine error state and recovers via retryBotMove", async () => {
    const engine = new ControllableBotEngine();
    const { result } = renderHook(() =>
      useChessGame({ engineFactory: () => engine, minBotMoveMs: 0 }),
    );

    act(() => {
      result.current.startMatch();
      result.current.tryMove("e2", "e4");
    });

    await act(async () => {
      engine.calls[0].reject(new Error("Falha ao carregar WASM."));
    });

    expect(result.current.botStatus).toBe("error");
    expect(result.current.botError).toBe("Falha ao carregar WASM.");
    expect(result.current.canPlayerMove).toBe(false);

    act(() => {
      result.current.retryBotMove();
    });
    expect(result.current.botStatus).toBe("loading");
    expect(engine.calls).toHaveLength(2);

    await act(async () => {
      engine.calls[1].resolve({ from: "c7", to: "c5" });
    });

    expect(result.current.botStatus).toBe("idle");
    expect(result.current.botError).toBeNull();
    expect(result.current.history.map((m) => m.san)).toEqual(["e4", "c5"]);
  });

  it("resets flipped to false when reopening setup after a Black match and starting implicitly as White", () => {
    const engine = new ControllableBotEngine();
    const { result } = renderHook(() =>
      useChessGame({ engineFactory: () => engine, minBotMoveMs: 0 }),
    );

    act(() => {
      result.current.startMatch({ mode: "bot", sideChoice: "b" });
    });
    expect(result.current.flipped).toBe(true);

    act(() => {
      result.current.openSetup();
      result.current.setConfig({ sideChoice: "w" });
      result.current.tryMove("e2", "e4");
    });
    expect(result.current.flipped).toBe(false);
  });

  it("persists open-chess:current-match once per state change when persistMatch is enabled (#27)", () => {
    window.localStorage.removeItem(CURRENT_MATCH_STORAGE_KEY);
    const setItemSpy = vi.spyOn(Storage.prototype, "setItem");
    const countMatchWrites = () =>
      setItemSpy.mock.calls.filter(([key]) => key === CURRENT_MATCH_STORAGE_KEY).length;

    try {
      const engine = new ControllableBotEngine();
      const { result } = renderHook(() =>
        useChessGame({
          engineFactory: () => engine,
          minBotMoveMs: 0,
          persistMatch: true,
        }),
      );

      expect(countMatchWrites()).toBe(1);

      setItemSpy.mockClear();
      act(() => {
        result.current.startMatch({ mode: "local" });
      });
      expect(countMatchWrites()).toBe(1);

      setItemSpy.mockClear();
      act(() => {
        expect(result.current.tryMove("e2", "e4")).toBe(true);
      });
      expect(countMatchWrites()).toBe(1);
    } finally {
      setItemSpy.mockRestore();
      window.localStorage.removeItem(CURRENT_MATCH_STORAGE_KEY);
    }
  });

  it("synchronizes active clock side with game.turn() on undo in timed local matches (#39)", () => {
    vi.useFakeTimers();
    const tc = findTimeControlById("3+2");
    const { result } = renderHook(() => useChessGame({ clockTickMs: 100 }));

    act(() => {
      result.current.startMatch({ mode: "local", timeControl: tc });
    });
    expect(result.current.clockState.activeColor).toBe("w");

    act(() => {
      expect(result.current.tryMove("e2", "e4")).toBe(true);
    });
    expect(result.current.turn).toBe("b");
    expect(result.current.clockState.activeColor).toBe("b");

    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    const blackAfterTick = result.current.clockState.blackMs;
    const whiteBeforeUndo = result.current.clockState.whiteMs;
    expect(blackAfterTick).toBeLessThan(180_000);

    // Undo White's move -> turn returns to White and White's clock must tick, not Black's
    act(() => {
      result.current.undo();
    });
    expect(result.current.turn).toBe("w");
    expect(result.current.clockState.activeColor).toBe("w");

    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(result.current.clockState.whiteMs).toBeLessThan(whiteBeforeUndo);
    expect(result.current.clockState.blackMs).toBe(blackAfterTick);
  });

  it("synchronizes active clock side with game.turn() on undo in timed bot matches (#39)", async () => {
    vi.useFakeTimers();
    const engine = new ControllableBotEngine();
    const tc = findTimeControlById("5+0");
    const { result } = renderHook(() =>
      useChessGame({
        engineFactory: () => engine,
        minBotMoveMs: 0,
        clockTickMs: 100,
      }),
    );

    act(() => {
      result.current.startMatch({ mode: "bot", sideChoice: "w", timeControl: tc });
    });
    expect(result.current.clockState.activeColor).toBe("w");

    // Human plays e4 -> Bot (Black) starts thinking and Black's clock becomes active
    act(() => {
      expect(result.current.tryMove("e2", "e4")).toBe(true);
    });
    expect(result.current.turn).toBe("b");
    expect(result.current.clockState.activeColor).toBe("b");
    expect(engine.calls).toHaveLength(1);

    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    const blackBeforeUndo = result.current.clockState.blackMs;
    const whiteBeforeUndo = result.current.clockState.whiteMs;
    expect(blackBeforeUndo).toBeLessThan(300_000);

    // Undo while Bot is thinking -> cancels Bot turn and switches active clock back to White
    await act(async () => {
      result.current.undo();
      await Promise.resolve();
    });
    expect(result.current.turn).toBe("w");
    expect(result.current.clockState.activeColor).toBe("w");

    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(result.current.clockState.whiteMs).toBeLessThan(whiteBeforeUndo);
    expect(result.current.clockState.blackMs).toBe(blackBeforeUndo);
  });
});
