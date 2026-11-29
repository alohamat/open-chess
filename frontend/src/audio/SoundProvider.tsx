import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { SOUND_STORAGE_KEY, SoundContext, type SoundContextValue } from "./soundContext";
import type { SoundCue } from "./soundEvents";
import { createSoundSynthesizer, type SoundSynthesizer } from "./soundSynth";

function readStoredSoundEnabled(): boolean {
  try {
    return localStorage.getItem(SOUND_STORAGE_KEY) !== "off";
  } catch {
    return true;
  }
}

export interface SoundProviderProps {
  children: ReactNode;
  synth?: SoundSynthesizer;
}

export function SoundProvider({ children, synth }: SoundProviderProps) {
  const [soundEnabled, setSoundEnabledState] = useState<boolean>(readStoredSoundEnabled);
  const enabledRef = useRef(soundEnabled);
  const ownedSynthRef = useRef<SoundSynthesizer | null>(null);
  const synthPropRef = useRef<SoundSynthesizer | undefined>(synth);

  useEffect(() => {
    synthPropRef.current = synth;
  }, [synth]);

  useEffect(() => {
    enabledRef.current = soundEnabled;
    try {
      localStorage.setItem(SOUND_STORAGE_KEY, soundEnabled ? "on" : "off");
    } catch {
      /* storage unavailable: keep preference for this session */
    }
  }, [soundEnabled]);

  useEffect(() => {
    return () => {
      ownedSynthRef.current?.dispose();
      ownedSynthRef.current = null;
    };
  }, []);

  const getSynth = useCallback((): SoundSynthesizer => {
    if (synthPropRef.current) return synthPropRef.current;
    if (!ownedSynthRef.current) {
      ownedSynthRef.current = createSoundSynthesizer();
    }
    return ownedSynthRef.current;
  }, []);

  const playSound = useCallback(
    (cue: SoundCue) => {
      if (!enabledRef.current) return;
      getSynth().play(cue);
    },
    [getSynth],
  );

  const setSoundEnabled = useCallback(
    (next: boolean) => {
      const wasEnabled = enabledRef.current;
      enabledRef.current = next;
      setSoundEnabledState(next);
      if (!wasEnabled && next) {
        getSynth().play("move-self");
      }
    },
    [getSynth],
  );

  const toggleSound = useCallback(() => {
    setSoundEnabled(!enabledRef.current);
  }, [setSoundEnabled]);

  const value = useMemo<SoundContextValue>(
    () => ({
      soundEnabled,
      setSoundEnabled,
      toggleSound,
      playSound,
    }),
    [playSound, setSoundEnabled, soundEnabled, toggleSound],
  );

  return <SoundContext.Provider value={value}>{children}</SoundContext.Provider>;
}
