import { Chess } from "chess.js";
import { describe, expect, it } from "vitest";
import { buildMatchPgn, parsePgnGame } from "./pgn";

describe("PGN import and export utilities", () => {
  it("parses a valid PGN with headers and reconstructs fens", () => {
    const pgn = `[Event "Torneio Local"]
[White "Ana"]
[Black "Bruno"]
[Result "1-0"]

1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 1-0`;

    const parsed = parsePgnGame(pgn);
    expect(parsed.white).toBe("Ana");
    expect(parsed.black).toBe("Bruno");
    expect(parsed.result).toBe("1-0");
    expect(parsed.event).toBe("Torneio Local");
    expect(parsed.history).toHaveLength(6);
    expect(parsed.fens).toHaveLength(7);
    expect(parsed.fens[0]).toBe(new Chess().fen());
  });

  it("throws descriptive errors on empty or invalid PGN", () => {
    expect(() => parsePgnGame("   ")).toThrow(/cole ou selecione/i);
    expect(() => parsePgnGame("1. e4 e5 2. Zz9")).toThrow(/inválido/i);
    expect(() => parsePgnGame('[White "A"]\n[Result "*"]\n\n*')).toThrow(/não contém lances/i);
  });

  it("builds a valid PGN from match history that round-trips through parsePgnGame", () => {
    const g = new Chess();
    g.move("e4");
    g.move("e5");
    g.move("Qh5");
    g.move("Nc6");
    g.move("Bc4");
    g.move("Nf6");
    g.move("Qxf7");
    const history = g.history({ verbose: true });

    const pgn = buildMatchPgn({
      history,
      status: { kind: "checkmate", winner: "w" },
      config: {
        mode: "bot",
        sideChoice: "w",
        difficulty: { mode: "elo", elo: 1200 },
        coachMode: true,
      },
      playerColor: "w",
    });

    expect(pgn).toContain('[White "Jogador"]');
    expect(pgn).toContain('[Black "Bot treinador"]');
    expect(pgn).toContain('[Result "1-0"]');
    expect(pgn).toContain("Qxf7#");

    const reparsed = parsePgnGame(pgn);
    expect(reparsed.history).toHaveLength(7);
    expect(reparsed.result).toBe("1-0");
  });
});
