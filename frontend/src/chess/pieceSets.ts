export type PieceSetId =
  | "cburnett"
  | "merida"
  | "california"
  | "maestro"
  | "neo"
  | "pixel"
  | "minimal";

export interface PieceSetInfo {
  id: PieceSetId;
  name: string;
  description: string;
  external?: boolean;
}

export const PIECE_SETS: PieceSetInfo[] = [
  {
    id: "cburnett",
    name: "Clássico (CBurnett)",
    description: "O clássico padrão do Lichess e torneios digitais.",
    external: true,
  },
  {
    id: "merida",
    name: "Merida",
    description: "Conjunto tradicional de torneio com traços e sombreamento ricos.",
    external: true,
  },
  {
    id: "california",
    name: "Califórnia",
    description: "Silhueta elegante com base larga e proporções clássicas.",
    external: true,
  },
  {
    id: "maestro",
    name: "Maestro",
    description: "Design contemporâneo refinado com sombreamento suave.",
    external: true,
  },
  {
    id: "neo",
    name: "Neo Moderno",
    description: "Formas arredondadas, limpas e contemporâneas.",
  },
  {
    id: "pixel",
    name: "Pixel Retro",
    description: "Estilo 8-bit com bordas nítidas para tabuleiros arcade.",
  },
  {
    id: "minimal",
    name: "Minimalista",
    description: "Geometria enxuta de alto contraste e linhas arquitetônicas.",
  },
];

export const DEFAULT_PIECE_SET: PieceSetId = "cburnett";
export const PIECE_SET_STORAGE_KEY = "open-chess:piece-set";

export function isPieceSetId(value: unknown): value is PieceSetId {
  return PIECE_SETS.some((s) => s.id === value);
}

export function isExternalPieceSet(id: PieceSetId): boolean {
  return PIECE_SETS.some((s) => s.id === id && s.external);
}
