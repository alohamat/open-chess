import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findTimeControlById, UNTIMED_CONTROL } from "../timeControl";
import { useChessGame } from "../useChessGame";
import {
  createPeerRoomTransport,
  isRoomMessage,
  parseIceServers,
  resolvePeerOptions,
} from "./peerTransport";
import {
  extractRoomCode,
  generateRoomCode,
  ROOM_CODE_LENGTH,
  type RoomConnectionStatus,
  type RoomMessage,
  type RoomRole,
  type RoomTransport,
  type RoomTransportFactory,
  type RoomTransportState,
} from "./types";

const peerMockState = vi.hoisted(() => ({
  constructorCalls: [] as unknown[][],
  instances: [] as Array<{
    handlers: Map<string, (...args: unknown[]) => void>;
    emit: (event: string, ...args: unknown[]) => void;
    connect: ReturnType<typeof vi.fn>;
    destroy: ReturnType<typeof vi.fn>;
  }>,
}));

vi.mock("peerjs", () => {
  class MockPeer {
    handlers = new Map<string, (...args: unknown[]) => void>();
    connect = vi.fn();
    destroy = vi.fn();

    constructor(...args: unknown[]) {
      peerMockState.constructorCalls.push(args);
      peerMockState.instances.push(this);
    }

    on(event: string, cb: (...args: unknown[]) => void) {
      this.handlers.set(event, cb);
      return this;
    }

    emit(event: string, ...args: unknown[]) {
      this.handlers.get(event)?.(...args);
    }
  }

  return { default: MockPeer };
});

function createControllableRoomHub() {
  const rooms = new Map<
    string,
    {
      host?: {
        emitMsg: (m: RoomMessage) => void;
        emitState: (s: RoomTransportState) => void;
      };
      guest?: {
        emitMsg: (m: RoomMessage) => void;
        emitState: (s: RoomTransportState) => void;
      };
    }
  >();

  const factory: RoomTransportFactory = ({ role, code }: { role: RoomRole; code: string }): RoomTransport => {
    const msgHandlers = new Set<(m: RoomMessage) => void>();
    const stateHandlers = new Set<(s: RoomTransportState) => void>();
    let currentStatus: RoomConnectionStatus = role === "host" ? "waiting" : "joining";

    const emitMsg = (m: RoomMessage) => {
      for (const h of msgHandlers) h(m);
    };
    const emitState = (s: RoomTransportState) => {
      currentStatus = s.status;
      for (const h of stateHandlers) h(s);
    };

    const room = rooms.get(code) ?? {};
    rooms.set(code, room);
    room[role] = { emitMsg, emitState };

    if (role === "guest" && room.host) {
      queueMicrotask(() => {
        room.host?.emitState({ status: "connected" });
        room.guest?.emitState({ status: "connected" });
        room.host?.emitMsg({ type: "hello", role: "guest" });
      });
    } else if (role === "guest" && !room.host) {
      queueMicrotask(() => {
        emitState({ status: "error", error: "Sala não encontrada." });
      });
    }

    return {
      code,
      role,
      send(message) {
        const peer = role === "host" ? room.guest : room.host;
        if (peer) {
          queueMicrotask(() => peer.emitMsg(message));
        }
      },
      onMessage(handler) {
        msgHandlers.add(handler);
        return () => msgHandlers.delete(handler);
      },
      onStateChange(handler) {
        stateHandlers.add(handler);
        handler({ status: currentStatus });
        return () => stateHandlers.delete(handler);
      },
      reconnect() {
        const currentRoom = rooms.get(code);
        if (role === "guest" && currentRoom?.host) {
          queueMicrotask(() => {
            currentRoom.host?.emitState({ status: "connected" });
            currentRoom.guest?.emitState({ status: "connected" });
            currentRoom.host?.emitMsg({ type: "hello", role: "guest" });
          });
        }
      },
      close() {
        msgHandlers.clear();
        stateHandlers.clear();
      },
    };
  };

  return {
    factory,
    inject(code: string, target: RoomRole, message: unknown) {
      rooms.get(code)?.[target]?.emitMsg(message as RoomMessage);
    },
    dropConnection(code: string) {
      const room = rooms.get(code);
      room?.host?.emitState({
        status: "disconnected",
        error: "O oponente desconectou da sala. Aguardando reconexão...",
      });
      room?.guest?.emitState({
        status: "disconnected",
        error: "Conexão interrompida. Tentando reconectar...",
      });
    },
  };
}

function createInMemoryRoomHub(): RoomTransportFactory {
  return createControllableRoomHub().factory;
}

describe("Private Room Multiplayer & Clocks (#21)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("extracts room codes from raw codes and invite URLs", () => {
    expect(extractRoomCode("abc123")).toBe("ABC123");
    expect(extractRoomCode("https://open-chess.app/?room=xy98zk")).toBe("XY98ZK");
    expect(extractRoomCode("?room=test42")).toBe("TEST42");
    expect(extractRoomCode("")).toBeNull();
  });

  it("synchronizes moves, clocks with increment, draw offers, and resignation between host and guest", async () => {
    const factory = createInMemoryRoomHub();

    const host = renderHook(() =>
      useChessGame({
        roomTransportFactory: factory,
        clockTickMs: 100,
        randomColor: () => "w",
      }),
    );
    const guest = renderHook(() =>
      useChessGame({
        roomTransportFactory: factory,
        clockTickMs: 100,
      }),
    );

    const tc3Plus2 = findTimeControlById("3+2");
    let roomCode = "";
    act(() => {
      host.result.current.setConfig({
        mode: "online",
        sideChoice: "w",
        timeControl: tc3Plus2,
      });
      roomCode = host.result.current.createPrivateRoom({
        sideChoice: "w",
        timeControl: tc3Plus2,
      });
    });

    expect(roomCode).toHaveLength(6);
    expect(host.result.current.roomState.status).toBe("waiting");

    await act(async () => {
      guest.result.current.joinPrivateRoom(roomCode);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(host.result.current.roomState.status).toBe("connected");
    expect(guest.result.current.roomState.status).toBe("connected");
    expect(host.result.current.playerColor).toBe("w");
    expect(guest.result.current.playerColor).toBe("b");
    expect(host.result.current.clockState.enabled).toBe(true);
    expect(guest.result.current.clockState.enabled).toBe(true);

    // Advance 1 second on White's clock, then Host plays e2->e4
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(host.result.current.clockState.whiteMs).toBeLessThanOrEqual(179_000);

    await act(async () => {
      expect(host.result.current.tryMove("e2", "e4")).toBe(true);
      await Promise.resolve();
    });

    // White got +2000ms increment
    expect(host.result.current.clockState.whiteMs).toBeGreaterThan(180_000);
    expect(guest.result.current.history).toHaveLength(1);
    expect(guest.result.current.history[0].san).toBe("e4");
    expect(guest.result.current.turn).toBe("b");

    // Host cannot move on Black's turn; Guest plays e7->e5
    expect(host.result.current.canPlayerMove).toBe(false);
    expect(guest.result.current.canPlayerMove).toBe(true);

    await act(async () => {
      expect(guest.result.current.tryMove("e7", "e5")).toBe(true);
      await Promise.resolve();
    });

    expect(host.result.current.history).toHaveLength(2);
    expect(host.result.current.history[1].san).toBe("e5");

    // Draw offer & decline
    await act(async () => {
      host.result.current.offerDraw();
      await Promise.resolve();
    });
    expect(guest.result.current.roomState.drawOfferFrom).toBe("w");

    await act(async () => {
      guest.result.current.respondDraw(false);
      await Promise.resolve();
    });
    expect(guest.result.current.roomState.drawOfferFrom).toBeNull();
    expect(host.result.current.status.kind).toBe("playing");

    // Resignation sync
    await act(async () => {
      guest.result.current.resign();
      await Promise.resolve();
    });
    expect(guest.result.current.status).toEqual({ kind: "resigned", winner: "w" });
    expect(host.result.current.status).toEqual({ kind: "resigned", winner: "w" });
  });

  it("ends the match on timeout and notifies peer", async () => {
    const factory = createInMemoryRoomHub();
    const host = renderHook(() =>
      useChessGame({ roomTransportFactory: factory, clockTickMs: 100 }),
    );
    const guest = renderHook(() =>
      useChessGame({ roomTransportFactory: factory, clockTickMs: 100 }),
    );

    const bullet = findTimeControlById("1+0");
    let code = "";
    act(() => {
      code = host.result.current.createPrivateRoom({
        sideChoice: "w",
        timeControl: bullet,
      });
    });

    await act(async () => {
      guest.result.current.joinPrivateRoom(code);
      await Promise.resolve();
      await Promise.resolve();
    });

    // Advance 61 seconds to flag White
    await act(async () => {
      vi.advanceTimersByTime(61_000);
      await Promise.resolve();
    });

    expect(host.result.current.status).toEqual({ kind: "timeout", winner: "b" });
    expect(guest.result.current.status).toEqual({ kind: "timeout", winner: "b" });
  });
});

describe("Multiplayer Security Hardening (#29) - Room Codes & PeerTransport", () => {
  beforeEach(() => {
    peerMockState.constructorCalls.length = 0;
    peerMockState.instances.length = 0;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("generates room codes via crypto.getRandomValues without using Math.random", () => {
    const mathRandomSpy = vi.spyOn(Math, "random");
    const getRandomValuesSpy = vi
      .spyOn(globalThis.crypto, "getRandomValues")
      .mockImplementation(<T extends ArrayBufferView | null>(array: T): T => {
        if (array instanceof Uint8Array) {
          for (let i = 0; i < array.length; i++) {
            array[i] = i;
          }
        }
        return array;
      });

    const code = generateRoomCode();

    expect(code).toHaveLength(ROOM_CODE_LENGTH);
    expect(code).toBe("ABCDEF");
    expect(getRandomValuesSpy).toHaveBeenCalled();
    expect(mathRandomSpy).not.toHaveBeenCalled();
  });

  it("validates RoomMessage payloads per message type and rejects malformed payloads", () => {
    const validTc = findTimeControlById("3+2");
    const startFen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

    expect(isRoomMessage({ type: "hello", role: "guest" })).toBe(true);
    expect(
      isRoomMessage({
        type: "match-init",
        hostColor: "w",
        timeControl: validTc,
        fen: startFen,
        whiteMs: 180_000,
        blackMs: 180_000,
        turn: "w",
      }),
    ).toBe(true);
    expect(
      isRoomMessage({
        type: "move",
        from: "e2",
        to: "e4",
        whiteMs: 179_000,
        blackMs: 180_000,
      }),
    ).toBe(true);
    expect(
      isRoomMessage({
        type: "move",
        from: "e7",
        to: "e8",
        promotion: "q",
        whiteMs: 10_000,
        blackMs: 20_000,
      }),
    ).toBe(true);
    expect(isRoomMessage({ type: "resign", color: "b" })).toBe(true);
    expect(isRoomMessage({ type: "draw-offer", from: "w" })).toBe(true);
    expect(isRoomMessage({ type: "draw-response", accepted: false })).toBe(true);
    expect(isRoomMessage({ type: "timeout", winner: "w" })).toBe(true);
    expect(isRoomMessage({ type: "rematch-request" })).toBe(true);
    expect(
      isRoomMessage({
        type: "rematch-accept",
        hostColor: "b",
        timeControl: UNTIMED_CONTROL,
      }),
    ).toBe(true);
    expect(isRoomMessage({ type: "leave" })).toBe(true);

    // Malformed payloads must be rejected
    expect(isRoomMessage(null)).toBe(false);
    expect(isRoomMessage("hello")).toBe(false);
    expect(isRoomMessage([])).toBe(false);
    expect(isRoomMessage({ type: "unknown-event" })).toBe(false);
    expect(isRoomMessage({ type: "hello", role: "admin" })).toBe(false);
    expect(isRoomMessage({ type: "resign" })).toBe(false);
    expect(isRoomMessage({ type: "resign", color: "x" })).toBe(false);
    expect(isRoomMessage({ type: "timeout", winner: "white" })).toBe(false);
    expect(isRoomMessage({ type: "draw-offer", from: 1 })).toBe(false);
    expect(isRoomMessage({ type: "draw-response", accepted: "yes" })).toBe(false);
    expect(
      isRoomMessage({
        type: "move",
        from: "z9",
        to: "e4",
        whiteMs: 10_000,
        blackMs: 10_000,
      }),
    ).toBe(false);
    expect(
      isRoomMessage({
        type: "move",
        from: "e2",
        to: "e4",
        promotion: "k",
        whiteMs: 10_000,
        blackMs: 10_000,
      }),
    ).toBe(false);
    expect(
      isRoomMessage({
        type: "move",
        from: "e2",
        to: "e4",
        whiteMs: Number.NaN,
        blackMs: 10_000,
      }),
    ).toBe(false);
    expect(
      isRoomMessage({
        type: "move",
        from: "e2",
        to: "e4",
        whiteMs: -500,
        blackMs: 10_000,
      }),
    ).toBe(false);
    expect(
      isRoomMessage({
        type: "move",
        from: "e2",
        to: "e4",
        whiteMs: Number.POSITIVE_INFINITY,
        blackMs: 10_000,
      }),
    ).toBe(false);
    expect(
      isRoomMessage({
        type: "match-init",
        hostColor: "w",
        timeControl: validTc,
        fen: "not-a-valid-fen",
        whiteMs: 180_000,
        blackMs: 180_000,
        turn: "w",
      }),
    ).toBe(false);
    expect(
      isRoomMessage({
        type: "match-init",
        hostColor: "w",
        timeControl: { ...validTc, initialMs: -1 },
        fen: startFen,
        whiteMs: 180_000,
        blackMs: 180_000,
        turn: "w",
      }),
    ).toBe(false);
    expect(
      isRoomMessage({
        type: "rematch-accept",
        hostColor: "w",
        timeControl: { id: "bad", category: "invalid", label: "x", initialMs: 10, incrementMs: 0 },
      }),
    ).toBe(false);
  });

  it("resolves optional PeerJS signaling server options from environment variables", () => {
    expect(resolvePeerOptions({})).toBeUndefined();
    expect(
      resolvePeerOptions({
        VITE_PEER_HOST: "peer.example.com",
        VITE_PEER_PORT: "9000",
        VITE_PEER_PATH: "myapp",
        VITE_PEER_SECURE: "true",
      }),
    ).toEqual({
      host: "peer.example.com",
      port: 9000,
      path: "/myapp",
      secure: true,
    });
    expect(
      resolvePeerOptions({
        VITE_PEER_HOST: "localhost",
        VITE_PEER_PORT: "invalid",
        VITE_PEER_PATH: "/peerjs",
        VITE_PEER_SECURE: "false",
      }),
    ).toEqual({
      host: "localhost",
      path: "/peerjs",
      secure: false,
    });
  });

  it("passes configured PeerJS signaling options and drops malformed incoming DataChannel payloads", () => {
    vi.stubEnv("VITE_PEER_HOST", "signal.open-chess.local");
    vi.stubEnv("VITE_PEER_PORT", "9001");
    vi.stubEnv("VITE_PEER_PATH", "/signal");
    vi.stubEnv("VITE_PEER_SECURE", "true");

    const transport = createPeerRoomTransport({ role: "host", code: "ABCDEF" });
    const received: RoomMessage[] = [];
    transport.onMessage((m) => received.push(m));

    expect(peerMockState.constructorCalls[0]).toEqual([
      "open-chess-room-ABCDEF",
      {
        host: "signal.open-chess.local",
        port: 9001,
        path: "/signal",
        secure: true,
      },
    ]);

    const peer = peerMockState.instances[0];
    const connHandlers = new Map<string, (...args: unknown[]) => void>();
    const fakeConn = {
      open: true,
      on(event: string, cb: (...args: unknown[]) => void) {
        connHandlers.set(event, cb);
        return this;
      },
      send: vi.fn(),
      close: vi.fn(),
    };

    peer.emit("connection", fakeConn);
    connHandlers.get("open")?.();
    connHandlers.get("data")?.({ type: "move", from: "bad", to: "e4", whiteMs: "NaN" });
    connHandlers.get("data")?.({ type: "resign" });
    connHandlers.get("data")?.({ type: "hello", role: "guest" });

    expect(received).toEqual([{ type: "hello", role: "guest" }]);
    transport.close();

    // Guest role also receives configured PeerJS options
    const guestTransport = createPeerRoomTransport({ role: "guest", code: "ABCDEF" });
    expect(peerMockState.constructorCalls[1]).toEqual([
      {
        host: "signal.open-chess.local",
        port: 9001,
        path: "/signal",
        secure: true,
      },
    ]);
    guestTransport.close();
  });
});

describe("Multiplayer Security Hardening (#29) - Adversarial Protocol Validation", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  async function setupConnectedMatch(timeControlId: string) {
    const hub = createControllableRoomHub();
    const tc = findTimeControlById(timeControlId);

    const host = renderHook(() =>
      useChessGame({
        roomTransportFactory: hub.factory,
        clockTickMs: 100,
        randomColor: () => "w",
      }),
    );
    const guest = renderHook(() =>
      useChessGame({
        roomTransportFactory: hub.factory,
        clockTickMs: 100,
      }),
    );

    let code = "";
    act(() => {
      code = host.result.current.createPrivateRoom({
        sideChoice: "w",
        timeControl: tc,
      });
    });

    await act(async () => {
      guest.result.current.joinPrivateRoom(code);
      await Promise.resolve();
      await Promise.resolve();
    });

    return { hub, host, guest, code, tc };
  }

  it("rejects forged remote resign specifying the local player color", async () => {
    const { hub, host, code } = await setupConnectedMatch("3+2");

    // Host is White; adversarial Guest claims White resigned
    act(() => {
      hub.inject(code, "host", { type: "resign", color: "w" });
    });

    expect(host.result.current.status.kind).toBe("playing");

    // Legitimate Black resignation is still accepted
    act(() => {
      hub.inject(code, "host", { type: "resign", color: "b" });
    });

    expect(host.result.current.status).toEqual({ kind: "resigned", winner: "w" });
  });

  it("rejects out-of-turn remote moves and protects clocks from arbitrary manipulation", async () => {
    const { hub, host, code } = await setupConnectedMatch("3+2");

    // White's turn: adversarial Black tries to move White's pawn and zero White's clock
    act(() => {
      hub.inject(code, "host", {
        type: "move",
        from: "e2",
        to: "e4",
        whiteMs: 1,
        blackMs: 999_999,
      });
    });

    expect(host.result.current.history).toHaveLength(0);
    expect(host.result.current.turn).toBe("w");
    expect(host.result.current.clockState.whiteMs).toBe(180_000);
    expect(host.result.current.clockState.blackMs).toBe(180_000);

    // White plays legally after 1s -> White gets +2s increment (181_000ms)
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    await act(async () => {
      expect(host.result.current.tryMove("e2", "e4")).toBe(true);
      await Promise.resolve();
    });

    const whiteMsAfterMove = host.result.current.clockState.whiteMs;
    expect(whiteMsAfterMove).toBeGreaterThan(180_000);

    // Black thinks 5s and sends a legal move with forged clocks (trying to drain White to 1ms and inflate Black to 999_999ms)
    act(() => {
      vi.advanceTimersByTime(5_000);
      hub.inject(code, "host", {
        type: "move",
        from: "e7",
        to: "e5",
        whiteMs: 1,
        blackMs: 999_999,
      });
    });

    expect(host.result.current.history.map((m) => m.san)).toEqual(["e4", "e5"]);
    expect(host.result.current.clockState.whiteMs).toBe(whiteMsAfterMove);
    expect(host.result.current.clockState.blackMs).toBeLessThanOrEqual(177_500);
    expect(host.result.current.clockState.blackMs).toBeGreaterThanOrEqual(176_000);
  });

  it("rejects premature, wrong-turn, or untimed remote timeout claims and accepts valid timeout within tolerance", async () => {
    const { hub, host, code } = await setupConnectedMatch("1+0");

    // 5 seconds elapsed -> White still has 55s left; forged timeout must be ignored
    act(() => {
      vi.advanceTimersByTime(5_000);
      hub.inject(code, "host", { type: "timeout", winner: "b" });
    });
    expect(host.result.current.status.kind).toBe("playing");

    // Wrong side claimed (it is White's turn, Black clock is paused)
    act(() => {
      hub.inject(code, "host", { type: "timeout", winner: "w" });
    });
    expect(host.result.current.status.kind).toBe("playing");

    // Advance to 59.5s elapsed (500ms remaining, within tolerance) -> remote timeout claim accepted
    act(() => {
      vi.advanceTimersByTime(54_500);
      hub.inject(code, "host", { type: "timeout", winner: "b" });
    });
    expect(host.result.current.status).toEqual({ kind: "timeout", winner: "b" });
    expect(host.result.current.clockState.whiteMs).toBe(0);

    // Untimed match must always reject timeout claims
    const untimed = await setupConnectedMatch("untimed");
    act(() => {
      untimed.hub.inject(untimed.code, "host", { type: "timeout", winner: "b" });
    });
    expect(untimed.host.result.current.status.kind).toBe("playing");
  });

  it("enforces role and lifecycle preconditions for hello, match-init, and rematch-accept", async () => {
    const { hub, host, guest, code, tc } = await setupConnectedMatch("3+2");

    await act(async () => {
      expect(host.result.current.tryMove("e2", "e4")).toBe(true);
      await Promise.resolve();
    });
    expect(host.result.current.history).toHaveLength(1);
    expect(guest.result.current.history).toHaveLength(1);

    const startFen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

    // Guest cannot send match-init to Host
    act(() => {
      hub.inject(code, "host", {
        type: "match-init",
        hostColor: "b",
        timeControl: findTimeControlById("1+0"),
        fen: startFen,
        whiteMs: 1_000,
        blackMs: 60_000,
        turn: "w",
      });
    });
    expect(host.result.current.playerColor).toBe("w");
    expect(host.result.current.history).toHaveLength(1);
    expect(host.result.current.config.timeControl.id).toBe(tc.id);

    // Host cannot re-send match-init to Guest mid-game to wipe board
    act(() => {
      hub.inject(code, "guest", {
        type: "match-init",
        hostColor: "b",
        timeControl: findTimeControlById("1+0"),
        fen: startFen,
        whiteMs: 60_000,
        blackMs: 1_000,
        turn: "w",
      });
    });
    expect(guest.result.current.playerColor).toBe("b");
    expect(guest.result.current.history).toHaveLength(1);

    // Guest cannot replay hello mid-game to reset Host's match
    act(() => {
      hub.inject(code, "host", { type: "hello", role: "guest" });
    });
    expect(host.result.current.history).toHaveLength(1);

    // Neither side can trigger rematch-accept while match is still playing
    act(() => {
      hub.inject(code, "guest", {
        type: "rematch-accept",
        hostColor: "b",
        timeControl: tc,
      });
      hub.inject(code, "host", {
        type: "rematch-accept",
        hostColor: "w",
        timeControl: tc,
      });
    });
    expect(host.result.current.history).toHaveLength(1);
    expect(guest.result.current.history).toHaveLength(1);

    // End the game via legitimate resignation from Guest (Black)
    await act(async () => {
      guest.result.current.resign();
      await Promise.resolve();
    });
    expect(host.result.current.status).toEqual({ kind: "resigned", winner: "w" });

    // After game ends: Guest still cannot send rematch-accept to Host (wrong role)
    act(() => {
      hub.inject(code, "host", {
        type: "rematch-accept",
        hostColor: "w",
        timeControl: tc,
      });
    });
    expect(host.result.current.status).toEqual({ kind: "resigned", winner: "w" });

    // After game ends: Host cannot force unsolicited rematch-accept when Guest did not request rematch
    act(() => {
      hub.inject(code, "guest", {
        type: "rematch-accept",
        hostColor: "b",
        timeControl: tc,
      });
    });
    expect(guest.result.current.status).toEqual({ kind: "resigned", winner: "w" });

    // Legitimate rematch (Host requests, Guest accepts -> Host authorizes rematch-accept)
    await act(async () => {
      host.result.current.requestRematch();
      await Promise.resolve();
    });
    expect(guest.result.current.roomState.rematchRequested).toBe(true);

    await act(async () => {
      guest.result.current.requestRematch();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(host.result.current.status.kind).toBe("playing");
    expect(guest.result.current.status.kind).toBe("playing");
    expect(host.result.current.playerColor).toBe("b");
    expect(guest.result.current.playerColor).toBe("w");
    expect(host.result.current.history).toHaveLength(0);
    expect(guest.result.current.history).toHaveLength(0);

    // Legitimate rematch in reverse direction (Guest requests, Host accepts)
    await act(async () => {
      host.result.current.resign();
      await Promise.resolve();
    });
    expect(guest.result.current.status).toEqual({ kind: "resigned", winner: "w" });

    await act(async () => {
      guest.result.current.requestRematch();
      await Promise.resolve();
    });
    expect(host.result.current.roomState.rematchRequested).toBe(true);

    await act(async () => {
      host.result.current.requestRematch();
      await Promise.resolve();
    });
    expect(host.result.current.status.kind).toBe("playing");
    expect(guest.result.current.status.kind).toBe("playing");
    expect(host.result.current.playerColor).toBe("w");
    expect(guest.result.current.playerColor).toBe("b");
  });

  it("rejects forged draw offers, unsolicited draw-response, and malformed injected payloads", async () => {
    const { hub, host, code } = await setupConnectedMatch("3+2");

    // Opponent cannot forge a draw offer with local player's color
    act(() => {
      hub.inject(code, "host", { type: "draw-offer", from: "w" });
    });
    expect(host.result.current.roomState.drawOfferFrom).toBeNull();

    // Opponent cannot end the game with an unsolicited draw-response when no draw was offered
    act(() => {
      hub.inject(code, "host", { type: "draw-response", accepted: true });
    });
    expect(host.result.current.status.kind).toBe("playing");

    // Malformed payloads injected directly into useChessGame are ignored cleanly
    act(() => {
      hub.inject(code, "host", { type: "resign", color: "invalid" });
      hub.inject(code, "host", { type: "move", from: "z9", to: "e4", whiteMs: -1, blackMs: 0 });
      hub.inject(code, "host", null);
    });
    expect(host.result.current.status.kind).toBe("playing");
    expect(host.result.current.history).toHaveLength(0);
  });

  it("parses VITE_ICE_SERVERS JSON and comma-separated TURN/STUN config into PeerJS options (#39)", () => {
    expect(parseIceServers("")).toBeUndefined();
    expect(parseIceServers("{invalid-json")).toBeUndefined();
    expect(parseIceServers("http://not-ice.example.com")).toBeUndefined();

    expect(
      parseIceServers(
        '[{"urls":"stun:stun.l.google.com:19302"},{"urls":["turn:turn.example.com:3478","turns:turn.example.com:5349"],"username":"chess","credential":"secret"}]',
      ),
    ).toEqual([
      { urls: "stun:stun.l.google.com:19302" },
      {
        urls: ["turn:turn.example.com:3478", "turns:turn.example.com:5349"],
        username: "chess",
        credential: "secret",
      },
    ]);

    expect(
      parseIceServers("stun:stun.l.google.com:19302, turn:turn.example.com:3478, bad://x"),
    ).toEqual([
      { urls: "stun:stun.l.google.com:19302" },
      { urls: "turn:turn.example.com:3478" },
    ]);

    expect(
      resolvePeerOptions({
        VITE_PEER_HOST: "signal.open-chess.local",
        VITE_ICE_SERVERS:
          '[{"urls":"turn:turn.open-chess.local:3478","username":"u1","credential":"p1"}]',
      }),
    ).toEqual({
      host: "signal.open-chess.local",
      config: {
        iceServers: [
          {
            urls: "turn:turn.open-chess.local:3478",
            username: "u1",
            credential: "p1",
          },
        ],
      },
    });
  });

  it("prevents host half-open connection race from preempting an in-progress handshake (#39)", () => {
    peerMockState.constructorCalls.length = 0;
    peerMockState.instances.length = 0;

    const states: RoomTransportState[] = [];
    const transport = createPeerRoomTransport({ role: "host", code: "RACE99" });
    transport.onStateChange((state) => states.push(state));

    const peer = peerMockState.instances[0];
    peer.emit("open");

    const makeFakeConn = () => {
      const handlers = new Map<string, (...args: unknown[]) => void>();
      return {
        open: false,
        handlers,
        on(event: string, cb: (...args: unknown[]) => void) {
          handlers.set(event, cb);
          return this;
        },
        send: vi.fn(),
        close: vi.fn(),
      };
    };

    const guest1 = makeFakeConn();
    const guest2 = makeFakeConn();

    // Guest 1 starts handshake (still half-open: open === false)
    peer.emit("connection", guest1);
    expect(guest1.close).not.toHaveBeenCalled();

    // Guest 2 arrives during Guest 1's handshake -> must be rejected without closing Guest 1
    peer.emit("connection", guest2);
    expect(guest2.close).toHaveBeenCalledTimes(1);
    expect(guest1.close).not.toHaveBeenCalled();

    // If Guest 1's handshake fails before opening, slot is freed and a new guest can connect
    guest1.handlers.get("close")?.();
    expect(states[states.length - 1]).toEqual({ status: "waiting" });

    const guest3 = makeFakeConn();
    peer.emit("connection", guest3);
    expect(guest3.close).not.toHaveBeenCalled();
    guest3.open = true;
    guest3.handlers.get("open")?.();
    expect(states[states.length - 1]).toEqual({ status: "connected" });

    transport.close();
  });

  it("resyncs board state and clocks on transient mid-match disconnect and rejects unsolicited state-sync (#39)", async () => {
    const { hub, host, guest, code, tc } = await setupConnectedMatch("3+2");

    // Host (White) plays e4 after 2s, Guest (Black) plays e5 after 3s
    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    await act(async () => {
      expect(host.result.current.tryMove("e2", "e4")).toBe(true);
      await Promise.resolve();
    });

    act(() => {
      vi.advanceTimersByTime(3_000);
    });
    await act(async () => {
      expect(guest.result.current.tryMove("e7", "e5")).toBe(true);
      await Promise.resolve();
    });

    expect(host.result.current.history.map((m) => m.san)).toEqual(["e4", "e5"]);
    expect(guest.result.current.history.map((m) => m.san)).toEqual(["e4", "e5"]);

    // Adversarial host cannot inject state-sync while connection is healthy (no prior disconnect)
    const startFen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
    act(() => {
      hub.inject(code, "guest", {
        type: "state-sync",
        hostColor: "w",
        timeControl: tc,
        fen: startFen,
        whiteMs: 180_000,
        blackMs: 1_000,
        turn: "w",
      });
    });
    expect(guest.result.current.history.map((m) => m.san)).toEqual(["e4", "e5"]);

    // Simulate transient drop mid-match -> both clocks pause
    const hostWhiteBeforeDrop = host.result.current.clockState.whiteMs;
    const hostBlackBeforeDrop = host.result.current.clockState.blackMs;
    act(() => {
      hub.dropConnection(code);
    });
    expect(host.result.current.roomState.status).toBe("disconnected");
    expect(guest.result.current.roomState.status).toBe("disconnected");
    expect(host.result.current.clockState.activeColor).toBeNull();
    expect(guest.result.current.clockState.activeColor).toBeNull();

    // Even if time passes while disconnected, clocks remain paused
    act(() => {
      vi.advanceTimersByTime(5_000);
    });
    expect(host.result.current.clockState.whiteMs).toBe(hostWhiteBeforeDrop);

    // Guest explicitly reconnects -> Host resyncs FEN/PGN + clocks and match continues cleanly
    await act(async () => {
      guest.result.current.reconnectPrivateRoom();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(host.result.current.roomState.status).toBe("connected");
    expect(guest.result.current.roomState.status).toBe("connected");
    expect(host.result.current.clockState.activeColor).toBe("w");
    expect(guest.result.current.clockState.activeColor).toBe("w");
    expect(guest.result.current.clockState.whiteMs).toBe(hostWhiteBeforeDrop);
    expect(guest.result.current.clockState.blackMs).toBe(hostBlackBeforeDrop);
    expect(guest.result.current.history.map((m) => m.san)).toEqual(["e4", "e5"]);

    // Subsequent move after reconnect synchronizes normally
    await act(async () => {
      expect(host.result.current.tryMove("g1", "f3")).toBe(true);
      await Promise.resolve();
    });
    expect(guest.result.current.history.map((m) => m.san)).toEqual(["e4", "e5", "Nf3"]);
  });

  it("auto-retries guest connection after transient WebRTC close in peerTransport (#39)", () => {
    peerMockState.constructorCalls.length = 0;
    peerMockState.instances.length = 0;

    const makeFakeConn = () => {
      const handlers = new Map<string, (...args: unknown[]) => void>();
      return {
        open: false,
        handlers,
        on(event: string, cb: (...args: unknown[]) => void) {
          handlers.set(event, cb);
          return this;
        },
        send: vi.fn(),
        close: vi.fn(),
      };
    };

    const conn1 = makeFakeConn();
    const conn2 = makeFakeConn();

    const transport = createPeerRoomTransport({ role: "guest", code: "RECON1" });
    const peer = peerMockState.instances[0];
    peer.connect.mockReturnValueOnce(conn1).mockReturnValueOnce(conn2);

    const states: RoomTransportState[] = [];
    transport.onStateChange((s) => states.push(s));

    peer.emit("open");
    conn1.open = true;
    conn1.handlers.get("open")?.();
    expect(states[states.length - 1]).toEqual({ status: "connected" });

    // Transient drop (no prior "leave" message) -> transitions to disconnected and schedules reconnect
    conn1.open = false;
    conn1.handlers.get("close")?.();
    expect(states[states.length - 1]?.status).toBe("disconnected");

    vi.advanceTimersByTime(1_000);
    expect(peer.connect).toHaveBeenCalledTimes(2);

    // Second connection opens -> sends hello again and returns to connected
    conn2.open = true;
    conn2.handlers.get("open")?.();
    expect(states[states.length - 1]).toEqual({ status: "connected" });
    expect(conn2.send).toHaveBeenCalledWith({ type: "hello", role: "guest" });

    transport.close();
  });
});
