import { createContext, useContext } from "react";
import type { PieceSetId } from "../chess/pieceSets";
import type { ThemeId } from "./themes";

export interface ThemeContextValue {
  theme: ThemeId;
  setTheme: (id: ThemeId) => void;
  pieceSet: PieceSetId;
  setPieceSet: (id: PieceSetId) => void;
}

export const ThemeContext = createContext<ThemeContextValue | null>(null);

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used inside ThemeProvider");
  return ctx;
}

export function useOptionalTheme(): ThemeContextValue | null {
  return useContext(ThemeContext);
}
