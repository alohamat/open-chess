import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  COACH_DELAY_STORAGE_KEY,
  CoachSettingsContext,
  DEFAULT_COACH_DELAY_MS,
  clampCoachDelayMs,
  type CoachSettingsContextValue,
} from "./coachSettingsContext";

function readStoredCoachDelayMs(): number {
  try {
    const raw = localStorage.getItem(COACH_DELAY_STORAGE_KEY);
    if (raw === null) return DEFAULT_COACH_DELAY_MS;
    const parsed = Number(raw);
    return clampCoachDelayMs(parsed);
  } catch {
    return DEFAULT_COACH_DELAY_MS;
  }
}

export interface CoachSettingsProviderProps {
  children: ReactNode;
}

export function CoachSettingsProvider({ children }: CoachSettingsProviderProps) {
  const [coachMoveDelayMs, setCoachMoveDelayState] = useState<number>(readStoredCoachDelayMs);

  useEffect(() => {
    try {
      localStorage.setItem(COACH_DELAY_STORAGE_KEY, String(coachMoveDelayMs));
    } catch {
      /* storage unavailable: keep preference for this session */
    }
  }, [coachMoveDelayMs]);

  const setCoachMoveDelayMs = useCallback((next: number) => {
    setCoachMoveDelayState(clampCoachDelayMs(next));
  }, []);

  const value = useMemo<CoachSettingsContextValue>(
    () => ({
      coachMoveDelayMs,
      setCoachMoveDelayMs,
    }),
    [coachMoveDelayMs, setCoachMoveDelayMs],
  );

  return (
    <CoachSettingsContext.Provider value={value}>{children}</CoachSettingsContext.Provider>
  );
}
