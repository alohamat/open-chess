import { createContext, useContext } from "react";
import type { SoundCue } from "./soundEvents";

export const SOUND_STORAGE_KEY = "open-chess:sound";

export interface SoundContextValue {
  soundEnabled: boolean;
  setSoundEnabled: (enabled: boolean) => void;
  toggleSound: () => void;
  playSound: (cue: SoundCue) => void;
}

export const FALLBACK_SOUND_CONTEXT: SoundContextValue = {
  soundEnabled: true,
  setSoundEnabled: () => {},
  toggleSound: () => {},
  playSound: () => {},
};

export const SoundContext = createContext<SoundContextValue>(FALLBACK_SOUND_CONTEXT);

export function useSound(): SoundContextValue {
  return useContext(SoundContext);
}
