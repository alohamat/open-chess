import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { UNTIMED_CONTROL, type TimeControl } from "./timeControl";
import { useChessClock } from "./useChessClock";

const BLITZ_3_2: TimeControl = {
  id: "blitz-3-2",
  label: "3+2",
  category: "blitz",
  initialMs: 180_000,
  incrementMs: 2_000,
};

const QUICK_1S: TimeControl = {
  id: "bullet-1s",
  label: "1s",
  category: "bullet",
  initialMs: 1_000,
  incrementMs: 0,
};

afterEach(() => {
  vi.useRealTimers();
});

describe("useChessClock", () => {
  it("ticks active side, applies increment on move, and triggers timeout", () => {
    vi.useFakeTimers();
    const onTimeout = vi.fn();

    const { result } = renderHook(() =>
      useChessClock({
        canTick: true,
        clockTickMs: 100,
        onTimeout,
      }),
    );

    act(() => {
      result.current.initClock(BLITZ_3_2, "w");
    });

    expect(result.current.clockStore.getSnapshot()).toEqual({
      enabled: true,
      whiteMs: 180_000,
      blackMs: 180_000,
      activeColor: "w",
    });

    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(result.current.clockStore.getSnapshot().whiteMs).toBe(179_000);

    act(() => {
      result.current.applyClockMove("w", false);
    });
    expect(result.current.clockStore.getSnapshot()).toMatchObject({
      whiteMs: 181_000,
      blackMs: 180_000,
      activeColor: "b",
    });

    act(() => {
      result.current.initClock(QUICK_1S, "b");
    });
    act(() => {
      vi.advanceTimersByTime(1_100);
    });

    expect(onTimeout).toHaveBeenCalledWith("w");
    expect(result.current.clockStore.getSnapshot().blackMs).toBe(0);
    expect(result.current.clockStore.getSnapshot().activeColor).toBeNull();
  });

  it("disables clock for untimed control and validates remote timeout bounds", () => {
    vi.useFakeTimers();
    const onTimeout = vi.fn();

    const { result } = renderHook(() =>
      useChessClock({
        canTick: true,
        clockTickMs: 100,
        onTimeout,
      }),
    );

    act(() => {
      result.current.initClock(UNTIMED_CONTROL, "w");
    });
    expect(result.current.clockStore.getSnapshot().enabled).toBe(false);

    act(() => {
      result.current.initClock(BLITZ_3_2, "b");
    });
    // Rejects spoofed timeout when Black still has 180s left
    expect(result.current.validateAndApplyRemoteTimeout("w")).toBe(false);

    // Accepts timeout when within 2s tolerance
    act(() => {
      result.current.setRemoteClock(180_000, 1_500, "b");
    });
    let accepted = false;
    act(() => {
      accepted = result.current.validateAndApplyRemoteTimeout("w");
    });
    expect(accepted).toBe(true);
    expect(result.current.clockStore.getSnapshot().blackMs).toBe(0);
    expect(result.current.clockStore.getSnapshot().activeColor).toBeNull();
  });
});
