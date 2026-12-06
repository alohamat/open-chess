import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AUTO_FLIP_2P_STORAGE_KEY,
  useAutoFlip2P,
  writeAutoFlip2P,
} from "./boardSettings";

describe("boardSettings useAutoFlip2P store (#39)", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("caches value across re-renders without re-reading localStorage and updates subscribers reactively", () => {
    const getItemSpy = vi.spyOn(Storage.prototype, "getItem");

    const { result, rerender } = renderHook(() => useAutoFlip2P());
    expect(result.current[0]).toBe(true);
    const initialReads = getItemSpy.mock.calls.filter(
      ([key]) => key === AUTO_FLIP_2P_STORAGE_KEY,
    ).length;
    expect(initialReads).toBe(1);

    // Re-rendering must read from the in-memory store rather than localStorage
    rerender();
    rerender();
    const afterRerenderReads = getItemSpy.mock.calls.filter(
      ([key]) => key === AUTO_FLIP_2P_STORAGE_KEY,
    ).length;
    expect(afterRerenderReads).toBe(1);

    act(() => {
      result.current[1](false);
    });
    expect(result.current[0]).toBe(false);
    expect(window.localStorage.getItem(AUTO_FLIP_2P_STORAGE_KEY)).toBe("false");

    // External writes propagate to active subscribers immediately
    act(() => {
      writeAutoFlip2P(true);
    });
    expect(result.current[0]).toBe(true);
  });

  it("synchronizes across tabs via window storage events", () => {
    const { result } = renderHook(() => useAutoFlip2P());
    expect(result.current[0]).toBe(true);

    act(() => {
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: AUTO_FLIP_2P_STORAGE_KEY,
          newValue: "false",
        }),
      );
    });
    expect(result.current[0]).toBe(false);
  });
});
