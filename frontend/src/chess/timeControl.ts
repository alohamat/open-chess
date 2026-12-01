export type TimeControlCategory = "untimed" | "bullet" | "blitz" | "rapid";

export interface TimeControl {
  id: string;
  category: TimeControlCategory;
  label: string;
  initialMs: number;
  incrementMs: number;
}

export const UNTIMED_CONTROL: TimeControl = {
  id: "untimed",
  category: "untimed",
  label: "Sem relógio",
  initialMs: 0,
  incrementMs: 0,
};

export const TIME_CONTROL_PRESETS: TimeControl[] = [
  UNTIMED_CONTROL,
  {
    id: "1+0",
    category: "bullet",
    label: "1+0",
    initialMs: 60_000,
    incrementMs: 0,
  },
  {
    id: "2+1",
    category: "bullet",
    label: "2+1",
    initialMs: 120_000,
    incrementMs: 1_000,
  },
  {
    id: "3+0",
    category: "blitz",
    label: "3+0",
    initialMs: 180_000,
    incrementMs: 0,
  },
  {
    id: "3+2",
    category: "blitz",
    label: "3+2",
    initialMs: 180_000,
    incrementMs: 2_000,
  },
  {
    id: "5+0",
    category: "blitz",
    label: "5+0",
    initialMs: 300_000,
    incrementMs: 0,
  },
  {
    id: "10+0",
    category: "rapid",
    label: "10+0",
    initialMs: 600_000,
    incrementMs: 0,
  },
  {
    id: "15+10",
    category: "rapid",
    label: "15+10",
    initialMs: 900_000,
    incrementMs: 10_000,
  },
];

export const DEFAULT_ONLINE_TIME_CONTROL: TimeControl = TIME_CONTROL_PRESETS.find(
  (tc) => tc.id === "10+0",
)!;

export const CATEGORY_LABELS: Record<TimeControlCategory, string> = {
  untimed: "Sem limite",
  bullet: "Bullet",
  blitz: "Blitz",
  rapid: "Rápidas",
};

export function findTimeControlById(id: string): TimeControl {
  return TIME_CONTROL_PRESETS.find((tc) => tc.id === id) ?? UNTIMED_CONTROL;
}

export function formatTimeControlPgnHeader(tc: TimeControl): string | null {
  if (tc.category === "untimed" || tc.initialMs <= 0) return null;
  const initialSec = Math.round(tc.initialMs / 1000);
  const incSec = Math.round(tc.incrementMs / 1000);
  return `${initialSec}+${incSec}`;
}

export function formatClockMs(ms: number): string {
  const clamped = Math.max(0, ms);
  if (clamped < 10_000) {
    const tenths = Math.floor(clamped / 100);
    const secs = Math.floor(tenths / 10);
    const remTenths = tenths % 10;
    return `${String(secs).padStart(2, "0")}.${remTenths}`;
  }
  const totalSeconds = Math.ceil(clamped / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}
