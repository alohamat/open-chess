import { Chess } from "chess.js";
import { normalizeFenKey } from "./analysisEngine";

const MAX_BOOK_PLY = 12;

const OPENING_LINES: [string, string[]][] = [
  ["Abertura do Peão do Rei", ["e4", "e5"]],
  ["Abertura Italiana", ["e4", "e5", "Nf3", "Nc6", "Bc4"]],
  ["Giuoco Piano", ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5", "c3", "Nf6", "d4"]],
  ["Defesa dos Dois Cavalos", ["e4", "e5", "Nf3", "Nc6", "Bc4", "Nf6"]],
  ["Ruy López", ["e4", "e5", "Nf3", "Nc6", "Bb5"]],
  ["Ruy López (Defesa Morphy)", ["e4", "e5", "Nf3", "Nc6", "Bb5", "a6", "Ba4", "Nf6", "O-O"]],
  ["Ruy López (Defesa Berlim)", ["e4", "e5", "Nf3", "Nc6", "Bb5", "Nf6"]],
  ["Abertura Escocesa", ["e4", "e5", "Nf3", "Nc6", "d4", "exd4", "Nxd4"]],
  ["Abertura dos Quatro Cavalos", ["e4", "e5", "Nf3", "Nc6", "Nc3", "Nf6"]],
  ["Defesa Petrov", ["e4", "e5", "Nf3", "Nf6"]],
  ["Defesa Philidor", ["e4", "e5", "Nf3", "d6"]],
  ["Gambito do Rei", ["e4", "e5", "f4", "exf4"]],
  ["Abertura Vienense", ["e4", "e5", "Nc3", "Nf6"]],
  ["Defesa Siciliana", ["e4", "c5"]],
  ["Siciliana Aberta", ["e4", "c5", "Nf3", "d6", "d4", "cxd4", "Nxd4", "Nf6", "Nc3"]],
  ["Siciliana Najdorf", ["e4", "c5", "Nf3", "d6", "d4", "cxd4", "Nxd4", "Nf6", "Nc3", "a6"]],
  ["Siciliana Dragão", ["e4", "c5", "Nf3", "d6", "d4", "cxd4", "Nxd4", "Nf6", "Nc3", "g6"]],
  ["Siciliana Clássica", ["e4", "c5", "Nf3", "Nc6", "d4", "cxd4", "Nxd4"]],
  ["Siciliana Alapin", ["e4", "c5", "c3"]],
  ["Siciliana Fechada", ["e4", "c5", "Nc3", "Nc6", "g3"]],
  ["Defesa Francesa", ["e4", "e6", "d4", "d5"]],
  ["Francesa (Variante do Avanço)", ["e4", "e6", "d4", "d5", "e5", "c5", "c3"]],
  ["Defesa Caro-Kann", ["e4", "c6", "d4", "d5"]],
  ["Defesa Escandinava", ["e4", "d5", "exd5", "Qxd5", "Nc3", "Qa5"]],
  ["Defesa Pirc", ["e4", "d6", "d4", "Nf6", "Nc3", "g6"]],
  ["Defesa Alekhine", ["e4", "Nf6", "e5", "Nd5"]],
  ["Gambito da Dama", ["d4", "d5", "c4"]],
  ["Gambito da Dama Recusado", ["d4", "d5", "c4", "e6", "Nc3", "Nf6"]],
  ["Gambito da Dama Aceito", ["d4", "d5", "c4", "dxc4"]],
  ["Defesa Eslava", ["d4", "d5", "c4", "c6", "Nf3", "Nf6"]],
  ["Sistema Londres", ["d4", "d5", "Bf4", "Nf6", "e3"]],
  ["Sistema Londres", ["d4", "Nf6", "Bf4", "g6", "e3"]],
  ["Defesa Índia do Rei", ["d4", "Nf6", "c4", "g6", "Nc3", "Bg7", "e4", "d6"]],
  ["Defesa Grünfeld", ["d4", "Nf6", "c4", "g6", "Nc3", "d5"]],
  ["Defesa Nimzo-Índia", ["d4", "Nf6", "c4", "e6", "Nc3", "Bb4"]],
  ["Defesa Índia da Dama", ["d4", "Nf6", "c4", "e6", "Nf3", "b6"]],
  ["Abertura Catalã", ["d4", "Nf6", "c4", "e6", "g3", "d5", "Bg2"]],
  ["Abertura Inglesa", ["c4", "e5", "Nc3", "Nf6"]],
  ["Abertura Inglesa Simétrica", ["c4", "c5", "Nc3", "Nc6"]],
  ["Abertura Réti", ["Nf3", "d5", "c4"]],
];

function buildOpeningMap(): Map<string, string> {
  const map = new Map<string, string>();
  const singleMoveNames: [string, string][] = [
    ["e4", "Abertura do Peão do Rei"],
    ["d4", "Abertura do Peão da Dama"],
    ["c4", "Abertura Inglesa"],
    ["Nf3", "Abertura Réti"],
  ];

  for (const [san, name] of singleMoveNames) {
    const g = new Chess();
    g.move(san);
    map.set(normalizeFenKey(g.fen()), name);
  }

  for (const [name, moves] of OPENING_LINES) {
    const g = new Chess();
    for (let i = 0; i < moves.length && i < MAX_BOOK_PLY; i++) {
      g.move(moves[i]);
      const key = normalizeFenKey(g.fen());
      if (!map.has(key) || i === moves.length - 1) {
        map.set(key, name);
      }
    }
  }
  return map;
}

const OPENING_MAP = buildOpeningMap();

export function lookupOpening(fenAfter: string, ply: number): string | null {
  if (ply < 1 || ply > MAX_BOOK_PLY) return null;
  return OPENING_MAP.get(normalizeFenKey(fenAfter)) ?? null;
}
