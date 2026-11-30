import type { PieceSetId } from "../chess/pieceSets";

export type ThemeId =
  | "classic"
  | "dark"
  | "glass"
  | "tournament"
  | "midnight"
  | "arcade"
  | "nordic"
  | "wood"
  | "marble"
  | "ocean";

export interface ThemeInfo {
  id: ThemeId;
  name: string;
  description: string;
  keywords: string[];
  defaultPieceSet: PieceSetId;
  /** Preview swatch: page background (supports CSS gradients), light square, dark square. */
  swatch: { bg: string; light: string; dark: string };
}

export const THEMES: ThemeInfo[] = [
  {
    id: "classic",
    name: "Clássico",
    description: "Papel quente e madeira de clube com peças CBurnett.",
    keywords: ["claro", "madeira", "light", "padrão", "cburnett", "staunton"],
    defaultPieceSet: "cburnett",
    swatch: { bg: "#f4eee3", light: "#ecd9b3", dark: "#a47650" },
  },
  {
    id: "tournament",
    name: "Torneio Verde",
    description: "Tabuleiro verde de campeonato sobre feltro suave com peças CBurnett.",
    keywords: ["verde", "torneio", "clássico", "campeonato", "green", "lichess"],
    defaultPieceSet: "cburnett",
    swatch: {
      bg: "radial-gradient(circle at top, #f3f6ef 0%, #dce4d3 100%)",
      light: "#eeeed2",
      dark: "#769656",
    },
  },
  {
    id: "wood",
    name: "Nogueira",
    description: "Madeira nobre com veios sutis e peças tradicionais Merida.",
    keywords: ["madeira", "nogueira", "carvalho", "merida", "clássico", "wood"],
    defaultPieceSet: "merida",
    swatch: {
      bg: "linear-gradient(135deg, #3b281a 0%, #24170e 100%)",
      light: "#e2c391",
      dark: "#8b5a2b",
    },
  },
  {
    id: "marble",
    name: "Mármore Real",
    description: "Pedra clara e verde-ardósia com peças elegantes Califórnia.",
    keywords: ["mármore", "pedra", "california", "claro", "marble"],
    defaultPieceSet: "california",
    swatch: {
      bg: "linear-gradient(135deg, #f3f5f4 0%, #dfe5e2 100%)",
      light: "#f2f4f3",
      dark: "#6a837b",
    },
  },
  {
    id: "dark",
    name: "Escuro",
    description: "Fundo grafite e madeira apagada com peças Merida, ideal para a noite.",
    keywords: ["dark", "noite", "escuro", "merida"],
    defaultPieceSet: "merida",
    swatch: { bg: "#16130f", light: "#b9a98f", dark: "#5f4c3a" },
  },
  {
    id: "midnight",
    name: "Meia-Noite Estrelada",
    description: "Céu noturno estrelado, painéis translúcidos e peças Neo.",
    keywords: ["azul", "noite", "estrelas", "céu", "índigo", "neo", "midnight"],
    defaultPieceSet: "neo",
    swatch: {
      bg: "radial-gradient(circle at 20% 20%, #23386b 0%, #0b1122 100%)",
      light: "#cad7ec",
      dark: "#475c82",
    },
  },
  {
    id: "ocean",
    name: "Oceano Profundo",
    description: "Águas abissais com ondas sutis e peças contemporâneas Maestro.",
    keywords: ["oceano", "azul", "mar", "maestro", "ocean", "blue"],
    defaultPieceSet: "maestro",
    swatch: {
      bg: "linear-gradient(160deg, #0b2239 0%, #133b5c 55%, #1d5478 100%)",
      light: "#d7e8f5",
      dark: "#3b6e94",
    },
  },
  {
    id: "glass",
    name: "Vidro",
    description: "Painéis translúcidos sobre um fundo esmeralda profundo com peças Maestro.",
    keywords: ["glass", "translúcido", "transparente", "vidro", "maestro"],
    defaultPieceSet: "maestro",
    swatch: {
      bg: "linear-gradient(135deg, #0f2a27 0%, #20483f 100%)",
      light: "#d4e6e0",
      dark: "#3d7268",
    },
  },
  {
    id: "arcade",
    name: "Arcade 8-Bit",
    description: "Grade retrô neon sobre fundo roxo com peças em Pixel Art.",
    keywords: ["pixel", "retro", "8-bit", "arcade", "neon", "roxo"],
    defaultPieceSet: "pixel",
    swatch: {
      bg: "linear-gradient(135deg, #1b102e 0%, #2b1647 100%)",
      light: "#f2dcff",
      dark: "#7b3fa8",
    },
  },
  {
    id: "nordic",
    name: "Nórdico",
    description: "Bétula clara, cinza-gelo e peças minimalistas de linhas limpas.",
    keywords: ["minimalista", "claro", "nórdico", "gelo", "clean", "minimal"],
    defaultPieceSet: "minimal",
    swatch: {
      bg: "linear-gradient(180deg, #f5f7f9 0%, #e7edf2 100%)",
      light: "#f0f3f6",
      dark: "#7c90a3",
    },
  },
];

export const DEFAULT_THEME: ThemeId = "classic";
export const THEME_STORAGE_KEY = "open-chess:theme";

export function isThemeId(value: unknown): value is ThemeId {
  return THEMES.some((t) => t.id === value);
}

export function getThemeInfo(id: ThemeId): ThemeInfo {
  return THEMES.find((t) => t.id === id) ?? THEMES[0];
}

function normalize(s: string): string {
  return s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

export function searchThemes(query: string): ThemeInfo[] {
  const q = normalize(query.trim());
  if (!q) return THEMES;
  return THEMES.filter((t) => normalize([t.name, t.description, ...t.keywords].join(" ")).includes(q));
}
