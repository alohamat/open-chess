import { Chess } from "chess.js";
import { describe, expect, it, vi } from "vitest";

describe("openingBook lazy initialization (#30)", () => {
  it("defers building the opening map until the first in-range lookupOpening call", async () => {
    let chessConstructions = 0;

    vi.resetModules();
    vi.doMock("chess.js", () => ({
      Chess: class TrackedChess extends Chess {
        constructor(...args: ConstructorParameters<typeof Chess>) {
          super(...args);
          chessConstructions += 1;
        }
      },
    }));

    try {
      const { lookupOpening } = await import("./openingBook");

      // Importing the module must not replay opening lines eagerly
      expect(chessConstructions).toBe(0);

      // Out-of-range ply short-circuits without building the map
      expect(lookupOpening("rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1", 0)).toBeNull();
      expect(lookupOpening("rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1", 20)).toBeNull();
      expect(chessConstructions).toBe(0);

      // First valid lookup initializes the opening map once
      const sicilian = new Chess();
      sicilian.move("e4");
      sicilian.move("c5");
      expect(lookupOpening(sicilian.fen(), 2)).toBe("Defesa Siciliana");
      const countAfterFirstBuild = chessConstructions;
      expect(countAfterFirstBuild).toBeGreaterThan(0);

      // Subsequent lookups reuse the cached map without re-running Chess replays
      const italian = new Chess();
      italian.move("e4");
      italian.move("e5");
      italian.move("Nf3");
      italian.move("Nc6");
      italian.move("Bc4");
      expect(lookupOpening(italian.fen(), 5)).toBe("Abertura Italiana");
      expect(chessConstructions).toBe(countAfterFirstBuild);
    } finally {
      vi.doUnmock("chess.js");
      vi.resetModules();
    }
  });
});
