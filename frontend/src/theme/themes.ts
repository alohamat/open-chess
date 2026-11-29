export type ThemeId = "classic" | "dark" | "glass";

export interface ThemeInfo {
  id: ThemeId;
  name: string;
  description: string;
  keywords: string[];
  /** Preview swatch: page background, light square, dark square. */
  swatch: { bg: string; light: string; dark: string };
}

export const THEMES: ThemeInfo[] = [
  {
    id: "classic",
    name: "Clássico",
    description: "Papel quente e madeira, como um tabuleiro de clube.",
    keywords: ["claro", "madeira", "light", "padrão"],
    swatch: { bg: "#f4eee3", light: "#ecd9b3", dark: "#a47650" },
  },
  {
    id: "dark",
    name: "Escuro",
    description: "Fundo grafite e madeira apagada, para jogar à noite.",
    keywords: ["dark", "noite", "escuro"],
    swatch: { bg: "#16130f", light: "#b9a98f", dark: "#5f4c3a" },
  },
  {
    id: "glass",
    name: "Vidro",
    description: "Painéis translúcidos sobre um fundo verde profundo.",
    keywords: ["glass", "translúcido", "transparente", "vidro"],
    swatch: { bg: "#1b3a36", light: "#d4e6e0", dark: "#3d7268" },
  },
];

export const DEFAULT_THEME: ThemeId = "classic";
export const THEME_STORAGE_KEY = "open-chess:theme";

export function isThemeId(value: unknown): value is ThemeId {
  return THEMES.some((t) => t.id === value);
}

function normalize(s: string): string {
  return s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

export function searchThemes(query: string): ThemeInfo[] {
  const q = normalize(query.trim());
  if (!q) return THEMES;
  return THEMES.filter((t) => normalize([t.name, t.description, ...t.keywords].join(" ")).includes(q));
}

