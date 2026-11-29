import type { SoundCue } from "./soundEvents";

export interface SoundSynthesizer {
  play(cue: SoundCue): void;
  dispose(): void;
}

function defaultAudioContextFactory(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  return new Ctor();
}

export function createSoundSynthesizer(
  audioContextFactory: () => AudioContext | null = defaultAudioContextFactory,
): SoundSynthesizer {
  let ctx: AudioContext | null = null;
  let noiseBuffer: AudioBuffer | null = null;
  let disposed = false;

  const ensureContext = (): AudioContext | null => {
    if (disposed) return null;
    if (!ctx) {
      try {
        ctx = audioContextFactory();
      } catch {
        return null;
      }
    }
    if (!ctx) return null;
    if (ctx.state === "suspended" || (ctx.state as string) === "interrupted") {
      try {
        void ctx.resume().catch(() => {});
      } catch {
        return null;
      }
    }
    return ctx;
  };

  const getNoiseBuffer = (ac: AudioContext): AudioBuffer => {
    if (noiseBuffer) return noiseBuffer;
    const length = Math.max(1, Math.floor(ac.sampleRate * 0.09));
    const buf = ac.createBuffer(1, length, ac.sampleRate);
    const data = buf.getChannelData(0);
    // Deterministic LCG avoids variance across runs while producing broadband click transient.
    let seed = 0x5f3759df;
    for (let i = 0; i < length; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const white = (seed / 0xffffffff) * 2 - 1;
      const env = Math.exp(-i / (ac.sampleRate * 0.014));
      data[i] = white * env;
    }
    noiseBuffer = buf;
    return buf;
  };

  const woodTap = (
    ac: AudioContext,
    at: number,
    opts: { bodyHz: number; filterHz: number; q: number; gain: number; duration: number },
  ) => {
    const src = ac.createBufferSource();
    src.buffer = getNoiseBuffer(ac);

    const filter = ac.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(opts.filterHz, at);
    filter.Q.setValueAtTime(opts.q, at);

    const noiseGain = ac.createGain();
    noiseGain.gain.setValueAtTime(opts.gain, at);
    noiseGain.gain.exponentialRampToValueAtTime(0.001, at + opts.duration);

    src.connect(filter);
    filter.connect(noiseGain);
    noiseGain.connect(ac.destination);
    src.start(at);
    src.stop(at + opts.duration + 0.01);

    const body = ac.createOscillator();
    body.type = "triangle";
    body.frequency.setValueAtTime(opts.bodyHz, at);
    body.frequency.exponentialRampToValueAtTime(Math.max(55, opts.bodyHz * 0.52), at + opts.duration);

    const bodyGain = ac.createGain();
    bodyGain.gain.setValueAtTime(opts.gain * 0.55, at);
    bodyGain.gain.exponentialRampToValueAtTime(0.001, at + opts.duration);

    body.connect(bodyGain);
    bodyGain.connect(ac.destination);
    body.start(at);
    body.stop(at + opts.duration + 0.01);
  };

  const softTone = (
    ac: AudioContext,
    at: number,
    hz: number,
    duration: number,
    gainPeak: number,
    type: "sine" | "triangle" = "sine",
  ) => {
    const osc = ac.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(hz, at);

    const g = ac.createGain();
    g.gain.setValueAtTime(0.001, at);
    g.gain.linearRampToValueAtTime(gainPeak, at + 0.008);
    g.gain.exponentialRampToValueAtTime(0.001, at + duration);

    osc.connect(g);
    g.connect(ac.destination);
    osc.start(at);
    osc.stop(at + duration + 0.01);
  };

  return {
    play(cue: SoundCue) {
      try {
        const ac = ensureContext();
        if (!ac) return;
        const now = ac.currentTime;
        switch (cue) {
          case "game-start":
            woodTap(ac, now, { bodyHz: 240, filterHz: 950, q: 2.2, gain: 0.2, duration: 0.045 });
            softTone(ac, now, 392, 0.14, 0.11, "triangle");
            softTone(ac, now + 0.085, 523.25, 0.18, 0.13, "triangle");
            break;
          case "move-self":
            woodTap(ac, now, { bodyHz: 235, filterHz: 1120, q: 2.8, gain: 0.34, duration: 0.052 });
            break;
          case "move-opponent":
            woodTap(ac, now, { bodyHz: 190, filterHz: 880, q: 2.6, gain: 0.32, duration: 0.056 });
            break;
          case "capture":
            woodTap(ac, now, { bodyHz: 155, filterHz: 1450, q: 1.8, gain: 0.44, duration: 0.072 });
            woodTap(ac, now + 0.014, { bodyHz: 310, filterHz: 2100, q: 3.1, gain: 0.24, duration: 0.045 });
            break;
          case "castle":
            woodTap(ac, now, { bodyHz: 230, filterHz: 1080, q: 2.8, gain: 0.3, duration: 0.048 });
            woodTap(ac, now + 0.068, { bodyHz: 205, filterHz: 960, q: 2.8, gain: 0.28, duration: 0.052 });
            break;
          case "promote":
            woodTap(ac, now, { bodyHz: 260, filterHz: 1250, q: 2.6, gain: 0.3, duration: 0.05 });
            softTone(ac, now, 523.25, 0.11, 0.11, "triangle");
            softTone(ac, now + 0.06, 659.25, 0.12, 0.12, "triangle");
            softTone(ac, now + 0.12, 783.99, 0.18, 0.14, "triangle");
            break;
          case "move-check":
            woodTap(ac, now, { bodyHz: 220, filterHz: 1350, q: 2.4, gain: 0.35, duration: 0.055 });
            softTone(ac, now + 0.01, 740, 0.15, 0.14, "triangle");
            softTone(ac, now + 0.065, 587.33, 0.17, 0.12, "sine");
            break;
          case "illegal":
            woodTap(ac, now, { bodyHz: 125, filterHz: 420, q: 3.5, gain: 0.24, duration: 0.042 });
            woodTap(ac, now + 0.06, { bodyHz: 112, filterHz: 380, q: 3.5, gain: 0.22, duration: 0.045 });
            break;
          case "game-end":
            woodTap(ac, now, { bodyHz: 195, filterHz: 1020, q: 2.4, gain: 0.28, duration: 0.06 });
            softTone(ac, now + 0.01, 440, 0.28, 0.13, "triangle");
            softTone(ac, now + 0.09, 554.37, 0.26, 0.12, "triangle");
            softTone(ac, now + 0.17, 659.25, 0.34, 0.14, "sine");
            break;
        }
      } catch {
        // Ignore transient Web Audio scheduling failures so gameplay is never interrupted.
      }
    },
    dispose() {
      disposed = true;
      noiseBuffer = null;
      if (ctx) {
        try {
          void ctx.close().catch(() => {});
        } catch {
          /* ignore close failures */
        }
        ctx = null;
      }
    },
  };
}
