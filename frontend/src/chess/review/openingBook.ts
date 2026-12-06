import { Chess } from "chess.js";
import { normalizeFenKey } from "./analysisEngine";

const MAX_BOOK_PLY = 16;

const OPENING_LINES: [string, string[]][] = [
  ["Abertura do Peão do Rei", ["e4", "e5"]],
  ["Abertura do Bispo", ["e4", "e5", "Bc4"]],
  ["Abertura do Bispo (Defesa Berlim)", ["e4", "e5", "Bc4", "Nf6"]],
  ["Abertura do Centro", ["e4", "e5", "d4", "exd4", "Qxd4", "Nc6"]],
  ["Gambito Dinamarquês", ["e4", "e5", "d4", "exd4", "c3", "dxc3", "Bc4"]],
  ["Abertura Italiana", ["e4", "e5", "Nf3", "Nc6", "Bc4"]],
  ["Giuoco Piano", ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5"]],
  ["Giuoco Pianissimo", ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5", "d3", "Nf6", "c3"]],
  ["Giuoco Piano (Linha Principal)", ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5", "c3", "Nf6", "d4", "exd4", "cxd4", "Bb4+"]],
  ["Gambito Evans", ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5", "b4", "Bxb4", "c3"]],
  ["Defesa dos Dois Cavalos", ["e4", "e5", "Nf3", "Nc6", "Bc4", "Nf6"]],
  ["Ataque Fegatello (Fried Liver)", ["e4", "e5", "Nf3", "Nc6", "Bc4", "Nf6", "Ng5", "d5", "exd5", "Nxd5", "Nxf7"]],
  ["Defesa dos Dois Cavalos (Linha Polerio)", ["e4", "e5", "Nf3", "Nc6", "Bc4", "Nf6", "Ng5", "d5", "exd5", "Na5"]],
  ["Defesa Húngara", ["e4", "e5", "Nf3", "Nc6", "Bc4", "Be7"]],
  ["Ruy López", ["e4", "e5", "Nf3", "Nc6", "Bb5"]],
  ["Ruy López (Variante das Trocas)", ["e4", "e5", "Nf3", "Nc6", "Bb5", "a6", "Bxc6", "dxc6"]],
  ["Ruy López (Defesa Morphy)", ["e4", "e5", "Nf3", "Nc6", "Bb5", "a6", "Ba4", "Nf6", "O-O", "Be7", "Re1", "b5", "Bb3"]],
  ["Ruy López (Ataque Marshall)", ["e4", "e5", "Nf3", "Nc6", "Bb5", "a6", "Ba4", "Nf6", "O-O", "Be7", "Re1", "b5", "Bb3", "O-O", "c3", "d5"]],
  ["Ruy López (Defesa Berlim)", ["e4", "e5", "Nf3", "Nc6", "Bb5", "Nf6", "O-O", "Nxe4"]],
  ["Ruy López (Defesa Steinitz)", ["e4", "e5", "Nf3", "Nc6", "Bb5", "d6"]],
  ["Abertura Escocesa", ["e4", "e5", "Nf3", "Nc6", "d4", "exd4", "Nxd4"]],
  ["Gambito Escocês", ["e4", "e5", "Nf3", "Nc6", "d4", "exd4", "Bc4"]],
  ["Abertura Ponziani", ["e4", "e5", "Nf3", "Nc6", "c3", "Nf6", "d4"]],
  ["Abertura dos Quatro Cavalos", ["e4", "e5", "Nf3", "Nc6", "Nc3", "Nf6"]],
  ["Quatro Cavalos (Variante Espanhola)", ["e4", "e5", "Nf3", "Nc6", "Nc3", "Nf6", "Bb5"]],
  ["Defesa Petrov", ["e4", "e5", "Nf3", "Nf6"]],
  ["Defesa Petrov (Linha Clássica)", ["e4", "e5", "Nf3", "Nf6", "Nxe5", "d6", "Nf3", "Nxe4", "d4"]],
  ["Gambito Stafford", ["e4", "e5", "Nf3", "Nf6", "Nxe5", "Nc6", "Nxc6", "dxc6"]],
  ["Defesa Philidor", ["e4", "e5", "Nf3", "d6", "d4", "Nf6", "Nc3"]],
  ["Gambito do Rei", ["e4", "e5", "f4"]],
  ["Gambito do Rei Aceito", ["e4", "e5", "f4", "exf4", "Nf3"]],
  ["Gambito do Rei Recusado (Falkbeer)", ["e4", "e5", "f4", "d5"]],
  ["Abertura Vienense", ["e4", "e5", "Nc3", "Nf6", "f4"]],
  ["Abertura Vienense (Max Lange)", ["e4", "e5", "Nc3", "Nc6", "Bc4", "Nf6"]],
  ["Defesa Siciliana", ["e4", "c5"]],
  ["Siciliana Aberta", ["e4", "c5", "Nf3", "d6", "d4", "cxd4", "Nxd4", "Nf6", "Nc3"]],
  ["Siciliana Najdorf", ["e4", "c5", "Nf3", "d6", "d4", "cxd4", "Nxd4", "Nf6", "Nc3", "a6"]],
  ["Siciliana Dragão", ["e4", "c5", "Nf3", "d6", "d4", "cxd4", "Nxd4", "Nf6", "Nc3", "g6"]],
  ["Siciliana Scheveningen", ["e4", "c5", "Nf3", "d6", "d4", "cxd4", "Nxd4", "Nf6", "Nc3", "e6"]],
  ["Siciliana Clássica", ["e4", "c5", "Nf3", "Nc6", "d4", "cxd4", "Nxd4", "Nf6", "Nc3"]],
  ["Siciliana Sveshnikov", ["e4", "c5", "Nf3", "Nc6", "d4", "cxd4", "Nxd4", "Nf6", "Nc3", "e5"]],
  ["Siciliana Dragão Acelerado", ["e4", "c5", "Nf3", "Nc6", "d4", "cxd4", "Nxd4", "g6"]],
  ["Siciliana Kan", ["e4", "c5", "Nf3", "e6", "d4", "cxd4", "Nxd4", "a6"]],
  ["Siciliana Taimanov", ["e4", "c5", "Nf3", "e6", "d4", "cxd4", "Nxd4", "Nc6"]],
  ["Siciliana Alapin", ["e4", "c5", "c3", "Nf6", "e5", "Nd5"]],
  ["Siciliana Alapin (2...d5)", ["e4", "c5", "c3", "d5", "exd5", "Qxd5"]],
  ["Siciliana Rossolimo", ["e4", "c5", "Nf3", "Nc6", "Bb5"]],
  ["Siciliana Moscou", ["e4", "c5", "Nf3", "d6", "Bb5+"]],
  ["Siciliana Fechada", ["e4", "c5", "Nc3", "Nc6", "g3", "g6", "Bg2"]],
  ["Ataque Grand Prix", ["e4", "c5", "Nc3", "Nc6", "f4", "g6", "Nf3"]],
  ["Gambito Smith-Morra", ["e4", "c5", "d4", "cxd4", "c3", "dxc3", "Nxc3"]],
  ["Defesa Francesa", ["e4", "e6", "d4", "d5"]],
  ["Francesa (Variante do Avanço)", ["e4", "e6", "d4", "d5", "e5", "c5", "c3", "Nc6", "Nf3"]],
  ["Francesa (Variante das Trocas)", ["e4", "e6", "d4", "d5", "exd5", "exd5", "Nf3"]],
  ["Francesa Winawer", ["e4", "e6", "d4", "d5", "Nc3", "Bb4"]],
  ["Francesa Clássica", ["e4", "e6", "d4", "d5", "Nc3", "Nf6"]],
  ["Francesa Tarrasch", ["e4", "e6", "d4", "d5", "Nd2", "Nf6"]],
  ["Defesa Caro-Kann", ["e4", "c6", "d4", "d5"]],
  ["Caro-Kann (Variante do Avanço)", ["e4", "c6", "d4", "d5", "e5", "Bf5"]],
  ["Caro-Kann (Variante das Trocas)", ["e4", "c6", "d4", "d5", "exd5", "cxd5", "Bd3"]],
  ["Caro-Kann Clássica", ["e4", "c6", "d4", "d5", "Nc3", "dxe4", "Nxe4", "Bf5"]],
  ["Ataque Panov-Botvinnik", ["e4", "c6", "d4", "d5", "exd5", "cxd5", "c4", "Nf6"]],
  ["Defesa Escandinava", ["e4", "d5", "exd5", "Qxd5", "Nc3", "Qa5"]],
  ["Defesa Escandinava Moderna", ["e4", "d5", "exd5", "Nf6", "d4", "Nxd5"]],
  ["Defesa Pirc", ["e4", "d6", "d4", "Nf6", "Nc3", "g6", "Nf3", "Bg7"]],
  ["Defesa Moderna", ["e4", "g6", "d4", "Bg7", "Nc3", "d6"]],
  ["Defesa Alekhine", ["e4", "Nf6", "e5", "Nd5", "d4", "d6"]],
  ["Defesa Nimzowitsch", ["e4", "Nc6", "d4", "d5"]],
  ["Gambito da Dama", ["d4", "d5", "c4"]],
  ["Gambito da Dama Recusado", ["d4", "d5", "c4", "e6", "Nc3", "Nf6", "Bg5", "Be7"]],
  ["Gambito da Dama Recusado (Linha Ragozin)", ["d4", "d5", "c4", "e6", "Nf3", "Nf6", "Nc3", "Bb4"]],
  ["Gambito da Dama Aceito", ["d4", "d5", "c4", "dxc4", "Nf3", "Nf6", "e3"]],
  ["Defesa Eslava", ["d4", "d5", "c4", "c6", "Nf3", "Nf6", "Nc3"]],
  ["Defesa Semi-Eslava", ["d4", "d5", "c4", "c6", "Nf3", "Nf6", "Nc3", "e6"]],
  ["Contragambito Albin", ["d4", "d5", "c4", "e5", "dxe5", "d4"]],
  ["Sistema Londres", ["d4", "d5", "Bf4", "Nf6", "e3", "c5", "c3"]],
  ["Sistema Londres", ["d4", "Nf6", "Bf4", "g6", "e3", "Bg7", "Nf3"]],
  ["Sistema Londres (2.Nf3)", ["d4", "d5", "Nf3", "Nf6", "Bf4", "e6", "e3"]],
  ["Ataque Torre", ["d4", "Nf6", "Nf3", "e6", "Bg5"]],
  ["Ataque Trompowsky", ["d4", "Nf6", "Bg5"]],
  ["Sistema Colle", ["d4", "d5", "Nf3", "Nf6", "e3", "e6", "Bd3"]],
  ["Defesa Índia do Rei", ["d4", "Nf6", "c4", "g6", "Nc3", "Bg7", "e4", "d6", "Nf3", "O-O"]],
  ["Defesa Grünfeld", ["d4", "Nf6", "c4", "g6", "Nc3", "d5", "cxd5", "Nxd5", "e4"]],
  ["Defesa Nimzo-Índia", ["d4", "Nf6", "c4", "e6", "Nc3", "Bb4", "e3", "O-O"]],
  ["Defesa Índia da Dama", ["d4", "Nf6", "c4", "e6", "Nf3", "b6", "g3", "Bb7"]],
  ["Defesa Bogo-Índia", ["d4", "Nf6", "c4", "e6", "Nf3", "Bb4+"]],
  ["Defesa Benoni Moderna", ["d4", "Nf6", "c4", "c5", "d5", "e6", "Nc3", "exd5", "cxd5", "d6"]],
  ["Gambito Benko", ["d4", "Nf6", "c4", "c5", "d5", "b5", "cxb5", "a6"]],
  ["Gambito Budapeste", ["d4", "Nf6", "c4", "e5", "dxe5", "Ng4"]],
  ["Defesa Holandesa", ["d4", "f5", "g3", "Nf6", "Bg2", "e6"]],
  ["Abertura Catalã", ["d4", "Nf6", "c4", "e6", "g3", "d5", "Bg2", "Be7", "Nf3", "O-O"]],
  ["Abertura Inglesa", ["c4", "e5", "Nc3", "Nf6", "Nf3", "Nc6"]],
  ["Abertura Inglesa Simétrica", ["c4", "c5", "Nc3", "Nc6", "g3", "g6"]],
  ["Abertura Réti", ["Nf3", "d5", "c4", "e6", "g3", "Nf6", "Bg2"]],
  ["Ataque Índio do Rei", ["Nf3", "d5", "g3", "Nf6", "Bg2", "e6", "O-O"]],
  ["Abertura Bird", ["f4", "d5", "Nf3", "Nf6", "e3"]],
  ["Abertura Larsen", ["b3", "e5", "Bb2", "Nc6"]],
];

function buildOpeningMap(): Map<string, string> {
  const map = new Map<string, string>();
  const singleMoveNames: [string, string][] = [
    ["e4", "Abertura do Peão do Rei"],
    ["d4", "Abertura do Peão da Dama"],
    ["c4", "Abertura Inglesa"],
    ["Nf3", "Abertura Réti"],
    ["g3", "Abertura Benko / Fianchetto"],
    ["b3", "Abertura Larsen"],
    ["f4", "Abertura Bird"],
  ];

  const twoMoveFallbacks: [string[], string][] = [
    [["e4", "e6"], "Defesa Francesa"],
    [["e4", "c6"], "Defesa Caro-Kann"],
    [["e4", "d5"], "Defesa Escandinava"],
    [["e4", "d6"], "Defesa Pirc"],
    [["e4", "g6"], "Defesa Moderna"],
    [["e4", "Nf6"], "Defesa Alekhine"],
    [["d4", "d5"], "Jogo do Peão da Dama"],
    [["d4", "Nf6"], "Defesa Índia"],
    [["d4", "f5"], "Defesa Holandesa"],
  ];

  for (const [san, name] of singleMoveNames) {
    const g = new Chess();
    g.move(san);
    map.set(normalizeFenKey(g.fen()), name);
  }

  for (const [moves, name] of twoMoveFallbacks) {
    const g = new Chess();
    for (const m of moves) g.move(m);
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

let openingMap: Map<string, string> | null = null;

function getOpeningMap(): Map<string, string> {
  if (!openingMap) {
    openingMap = buildOpeningMap();
  }
  return openingMap;
}

export function lookupOpening(fenAfter: string, ply: number): string | null {
  if (ply < 1 || ply > MAX_BOOK_PLY) return null;
  return getOpeningMap().get(normalizeFenKey(fenAfter)) ?? null;
}
