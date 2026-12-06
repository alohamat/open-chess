import { describe, expect, it } from "vitest";
import { buildArrowPolygonPoints, squareBoardCoords } from "./boardArrows";

describe("boardArrows", () => {
  it("computes normal and flipped board coordinates", () => {
    expect(squareBoardCoords("a8", false)).toEqual({ col: 0, row: 0 });
    expect(squareBoardCoords("h1", false)).toEqual({ col: 7, row: 7 });
    expect(squareBoardCoords("a8", true)).toEqual({ col: 7, row: 7 });
    expect(squareBoardCoords("h1", true)).toEqual({ col: 0, row: 0 });
  });

  it("returns null when origin and destination match", () => {
    expect(buildArrowPolygonPoints("e4", "e4", false)).toBeNull();
  });

  it("builds a 7-vertex polygon for straight and diagonal arrows", () => {
    const straight = buildArrowPolygonPoints("e2", "e4", false);
    expect(straight).not.toBeNull();
    expect(straight!.split(" ")).toHaveLength(7);

    const diagonal = buildArrowPolygonPoints("c1", "f4", true);
    expect(diagonal).not.toBeNull();
    expect(diagonal!.split(" ")).toHaveLength(7);
  });

  it("builds a 9-vertex L-shaped polygon for knight moves", () => {
    const knight = buildArrowPolygonPoints("g1", "f3", false);
    expect(knight).not.toBeNull();
    expect(knight!.split(" ")).toHaveLength(9);

    const horizontalKnight = buildArrowPolygonPoints("b1", "d2", false);
    expect(horizontalKnight).not.toBeNull();
    expect(horizontalKnight!.split(" ")).toHaveLength(9);
  });
});
