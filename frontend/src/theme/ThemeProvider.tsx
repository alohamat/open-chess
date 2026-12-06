import { useCallback, useEffect, useState, type ReactNode } from "react";
import {
  DEFAULT_PIECE_SET,
  PIECE_SET_STORAGE_KEY,
  isPieceSetId,
  type PieceSetId,
} from "../chess/pieceSets";
import { ThemeContext } from "./themeContext";
import { DEFAULT_THEME, THEME_STORAGE_KEY, getThemeInfo, isThemeId, type ThemeId } from "./themes";

function readStoredTheme(): ThemeId {
  try {
    const v = localStorage.getItem(THEME_STORAGE_KEY);
    return isThemeId(v) ? v : DEFAULT_THEME;
  } catch {
    return DEFAULT_THEME;
  }
}

function readStoredPieceSet(theme: ThemeId): PieceSetId {
  try {
    const v = localStorage.getItem(PIECE_SET_STORAGE_KEY);
    return isPieceSetId(v) ? v : getThemeInfo(theme).defaultPieceSet ?? DEFAULT_PIECE_SET;
  } catch {
    return getThemeInfo(theme).defaultPieceSet ?? DEFAULT_PIECE_SET;
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<ThemeId>(readStoredTheme);
  const [pieceSet, setPieceSetState] = useState<PieceSetId>(() =>
    readStoredPieceSet(readStoredTheme()),
  );

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      /* storage unavailable: theme still applies for this session */
    }
  }, [theme]);

  useEffect(() => {
    document.documentElement.dataset.pieceSet = pieceSet;
    try {
      localStorage.setItem(PIECE_SET_STORAGE_KEY, pieceSet);
    } catch {
      /* storage unavailable: piece set still applies for this session */
    }
  }, [pieceSet]);

  const setTheme = useCallback((id: ThemeId) => {
    setThemeState(id);
    setPieceSetState(getThemeInfo(id).defaultPieceSet);
  }, []);

  const setPieceSet = useCallback((id: PieceSetId) => {
    setPieceSetState(id);
  }, []);

  return (
    <ThemeContext.Provider value={{ theme, setTheme, pieceSet, setPieceSet }}>
      {children}
    </ThemeContext.Provider>
  );
}
