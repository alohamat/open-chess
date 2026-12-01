import { describe, expect, it } from "vitest";
import {
  TIME_CONTROL_PRESETS,
  UNTIMED_CONTROL,
  findTimeControlById,
  formatClockMs,
  formatTimeControlPgnHeader,
} from "./timeControl";

describe("timeControl", () => {
  it("exposes standard Bullet, Blitz, Rapid, and Untimed presets", () => {
    const ids = TIME_CONTROL_PRESETS.map((tc) => tc.id);
    expect(ids).toContain("untimed");
    expect(ids).toContain("1+0");
    expect(ids).toContain("2+1");
    expect(ids).toContain("3+0");
    expect(ids).toContain("3+2");
    expect(ids).toContain("5+0");
    expect(ids).toContain("10+0");
    expect(ids).toContain("15+10");
  });

  it("finds presets by id and falls back to untimed", () => {
    expect(findTimeControlById("3+2").initialMs).toBe(180_000);
    expect(findTimeControlById("3+2").incrementMs).toBe(2_000);
    expect(findTimeControlById("nonexistent")).toEqual(UNTIMED_CONTROL);
  });

  it("formats clock milliseconds cleanly including tenths under 10 seconds", () => {
    expect(formatClockMs(600_000)).toBe("10:00");
    expect(formatClockMs(185_000)).toBe("03:05");
    expect(formatClockMs(10_000)).toBe("00:10");
    expect(formatClockMs(9_900)).toBe("09.9");
    expect(formatClockMs(4_250)).toBe("04.2");
    expect(formatClockMs(0)).toBe("00.0");
    expect(formatClockMs(-500)).toBe("00.0");
  });

  it("formats PGN TimeControl header for timed games only", () => {
    expect(formatTimeControlPgnHeader(UNTIMED_CONTROL)).toBeNull();
    expect(formatTimeControlPgnHeader(findTimeControlById("3+2"))).toBe("180+2");
    expect(formatTimeControlPgnHeader(findTimeControlById("10+0"))).toBe("600+0");
  });
});
