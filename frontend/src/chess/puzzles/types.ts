export type PuzzleTheme =
  | "mate-in-1"
  | "mate-in-2"
  | "mate-in-3"
  | "fork"
  | "pin"
  | "skewer"
  | "discovered-attack"
  | "endgame"
  | "opening-trap";

export type PuzzleDifficulty = "beginner" | "intermediate" | "advanced";

export type PuzzleStatus = "playing" | "wrong" | "solved" | "solution";

export interface PuzzleItem {
  id: string;
  title: string;
  theme: PuzzleTheme;
  themes: PuzzleTheme[];
  difficulty: PuzzleDifficulty;
  rating: number;
  fen: string;
  /** UCI moves alternating player -> opponent -> player ... */
  solution: string[];
  hint: string;
  explanation: string;
  source: string;
  sourceUrl?: string;
}

export interface PuzzleThemeMeta {
  id: PuzzleTheme;
  label: string;
  description: string;
}

export interface PuzzleDifficultyMeta {
  id: PuzzleDifficulty;
  label: string;
  ratingRange: string;
}

export interface PuzzleProgressEntry {
  solvedAt: string;
  attempts: number;
  usedHint: boolean;
}

export type PuzzleProgressMap = Record<string, PuzzleProgressEntry>;
