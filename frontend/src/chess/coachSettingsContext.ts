import { createContext, useContext } from "react";

export const COACH_DELAY_STORAGE_KEY = "open-chess:coach-delay-ms";
export const DEFAULT_COACH_DELAY_MS = 3000;
export const MIN_COACH_DELAY_MS = 500;
export const MAX_COACH_DELAY_MS = 10000;
export const COACH_DELAY_STEP_MS = 500;
export const COACH_DELAY_PRESETS_MS = [1000, 2000, 3000, 5000, 8000] as const;

export function clampCoachDelayMs(ms: number): number {
  if (!Number.isFinite(ms)) return DEFAULT_COACH_DELAY_MS;
  const stepped = Math.round(ms / COACH_DELAY_STEP_MS) * COACH_DELAY_STEP_MS;
  return Math.max(MIN_COACH_DELAY_MS, Math.min(MAX_COACH_DELAY_MS, stepped));
}

export interface CoachSettingsContextValue {
  coachMoveDelayMs: number;
  setCoachMoveDelayMs: (ms: number) => void;
}

export const CoachSettingsContext = createContext<CoachSettingsContextValue>({
  coachMoveDelayMs: DEFAULT_COACH_DELAY_MS,
  setCoachMoveDelayMs: () => {},
});

export function useCoachSettings(): CoachSettingsContextValue {
  return useContext(CoachSettingsContext);
}
