import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findTimeControlById } from "../timeControl";
import { useChessGame } from "../useChessGame";
import {
  extractRoomCode,
  type RoomConnectionStatus,
  type RoomMessage,
  type RoomRole,
  type RoomTransport,
  type RoomTransportFactory,
  type RoomTransportState,
} from "./types";

function createInMemoryRoomHub(): RoomTransportFactory {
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

  return ({ role, code }: { role: RoomRole; code: string }): RoomTransport => {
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
      close() {
        msgHandlers.clear();
        stateHandlers.clear();
      },
    };
  };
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
