import { describe, expect, it, vi } from "vitest";
import { resolveMoveSound, type SoundCue } from "./soundEvents";
import { createSoundSynthesizer } from "./soundSynth";

const ALL_CUES: SoundCue[] = [
  "game-start",
  "move-self",
  "move-opponent",
  "capture",
  "castle",
  "promote",
  "move-check",
  "illegal",
  "game-end",
];

function createFakeAudioContext(initialState: AudioContextState = "running") {
  let closed = false;
  const oscillators: { type: OscillatorType; freq: number; started: number; stopped: number }[] = [];
  const buffers: { started: number }[] = [];

  const ctx = {
    currentTime: 1.0,
    sampleRate: 44100,
    state: initialState,
    destination: {},
    resume: vi.fn(() => Promise.resolve()),
    close: vi.fn(() => {
      closed = true;
      return Promise.resolve();
    }),
    createGain: vi.fn(() => ({
      gain: {
        value: 1,
        setValueAtTime: vi.fn(),
        exponentialRampToValueAtTime: vi.fn(),
        linearRampToValueAtTime: vi.fn(),
      },
      connect: vi.fn(),
    })),
    createBiquadFilter: vi.fn(() => ({
      type: "bandpass",
      frequency: { value: 800, setValueAtTime: vi.fn() },
      Q: { value: 1, setValueAtTime: vi.fn() },
      connect: vi.fn(),
    })),
    createOscillator: vi.fn(() => {
      const rec = { type: "sine" as OscillatorType, freq: 440, started: -1, stopped: -1 };
      oscillators.push(rec);
      return {
        get type() {
          return rec.type;
        },
        set type(v: OscillatorType) {
          rec.type = v;
        },
        frequency: {
          value: 440,
          setValueAtTime: vi.fn((val: number) => {
            rec.freq = val;
          }),
          exponentialRampToValueAtTime: vi.fn(),
        },
        connect: vi.fn(),
        start: vi.fn((when = 0) => {
          rec.started = when;
        }),
        stop: vi.fn((when = 0) => {
          rec.stopped = when;
        }),
      };
    }),
    createBuffer: vi.fn((_channels: number, length: number) => ({
      getChannelData: () => new Float32Array(length),
    })),
    createBufferSource: vi.fn(() => {
      const rec = { started: -1 };
      buffers.push(rec);
      return {
        buffer: null as unknown,
        connect: vi.fn(),
        start: vi.fn((when = 0) => {
          rec.started = when;
        }),
        stop: vi.fn(),
      };
    }),
  };

  return {
    ctx: ctx as unknown as AudioContext,
    oscillators,
    buffers,
    isClosed: () => closed,
  };
}

describe("resolveMoveSound", () => {
  it("enforces deterministic priority: game-end > move-check > promote > castle > capture > move", () => {
    // Checkmate via capturing promotion -> game-end wins
    expect(
      resolveMoveSound({
        move: { color: "w", flags: "cp", captured: "r", promotion: "q" },
        inCheck: true,
        gameOver: true,
        mode: "bot",
        playerColor: "w",
      }),
    ).toBe("game-end");

    // Non-terminal check via promotion capture -> move-check wins
    expect(
      resolveMoveSound({
        move: { color: "w", flags: "cp", captured: "r", promotion: "q" },
        inCheck: true,
        gameOver: false,
        mode: "bot",
        playerColor: "w",
      }),
    ).toBe("move-check");

    // Capturing promotion without check -> promote wins over capture
    expect(
      resolveMoveSound({
        move: { color: "w", flags: "cp", captured: "r", promotion: "q" },
        inCheck: false,
        gameOver: false,
        mode: "bot",
        playerColor: "w",
      }),
    ).toBe("promote");

    // Kingside and queenside castling -> castle
    expect(
      resolveMoveSound({
        move: { color: "w", flags: "k" },
        inCheck: false,
        gameOver: false,
        mode: "local",
        playerColor: "w",
      }),
    ).toBe("castle");
    expect(
      resolveMoveSound({
        move: { color: "b", flags: "q" },
        inCheck: false,
        gameOver: false,
        mode: "local",
        playerColor: "w",
      }),
    ).toBe("castle");

    // Standard capture and en passant capture -> capture
    expect(
      resolveMoveSound({
        move: { color: "w", flags: "c", captured: "p" },
        inCheck: false,
        gameOver: false,
        mode: "local",
        playerColor: "w",
      }),
    ).toBe("capture");
    expect(
      resolveMoveSound({
        move: { color: "w", flags: "e" },
        inCheck: false,
        gameOver: false,
        mode: "local",
        playerColor: "w",
      }),
    ).toBe("capture");
  });

  it("distinguishes move-self vs move-opponent in bot mode (including as Black) and local mode", () => {
    // Bot mode playing as Black
    expect(
      resolveMoveSound({
        move: { color: "w", flags: "n" },
        inCheck: false,
        gameOver: false,
        mode: "bot",
        playerColor: "b",
      }),
    ).toBe("move-opponent");
    expect(
      resolveMoveSound({
        move: { color: "b", flags: "n" },
        inCheck: false,
        gameOver: false,
        mode: "bot",
        playerColor: "b",
      }),
    ).toBe("move-self");

    // Local 2-player mode: White = move-self, Black = move-opponent
    expect(
      resolveMoveSound({
        move: { color: "w", flags: "n" },
        inCheck: false,
        gameOver: false,
        mode: "local",
        playerColor: "w",
      }),
    ).toBe("move-self");
    expect(
      resolveMoveSound({
        move: { color: "b", flags: "n" },
        inCheck: false,
        gameOver: false,
        mode: "local",
        playerColor: "w",
      }),
    ).toBe("move-opponent");
  });
});

describe("createSoundSynthesizer", () => {
  it("acts as a safe no-op in headless/jsdom or when AudioContext throws or rejects resume()", async () => {
    const headless = createSoundSynthesizer(() => null);
    for (const cue of ALL_CUES) {
      expect(() => headless.play(cue)).not.toThrow();
    }
    expect(() => headless.dispose()).not.toThrow();

    const throwingFactory = createSoundSynthesizer(() => {
      throw new Error("Audio disabled by policy");
    });
    expect(() => throwingFactory.play("move-self")).not.toThrow();

    const { ctx } = createFakeAudioContext("suspended");
    (ctx.resume as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error("User gesture needed"));
    const suspendedSynth = createSoundSynthesizer(() => ctx);
    expect(() => suspendedSynth.play("game-start")).not.toThrow();
    await Promise.resolve();
    expect(ctx.resume).toHaveBeenCalledTimes(1);
    suspendedSynth.dispose();
  });

  it("synthesizes non-harsh wooden/harmonic Web Audio graphs for all 9 cues and closes on dispose", () => {
    const fake = createFakeAudioContext("running");
    const synth = createSoundSynthesizer(() => fake.ctx);

    for (const cue of ALL_CUES) {
      const beforeOsc = fake.oscillators.length;
      const beforeBuf = fake.buffers.length;
      synth.play(cue);
      const addedNodes = fake.oscillators.length - beforeOsc + (fake.buffers.length - beforeBuf);
      expect(addedNodes).toBeGreaterThan(0);
    }

    // Never uses harsh 8-bit square or sawtooth waves
    for (const osc of fake.oscillators) {
      expect(["sine", "triangle"]).toContain(osc.type);
    }

    synth.dispose();
    expect(fake.isClosed()).toBe(true);
  });
});
