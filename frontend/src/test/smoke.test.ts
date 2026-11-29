import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);

describe("test & stockfish infrastructure", () => {
  it("resolves stockfish-19-lite-single js and wasm pair", () => {
    const stockfishPkg = require("stockfish") as { findEngine: (kind: string) => string };
    const jsPath = stockfishPkg.findEngine("lite-single");
    const wasmPath = jsPath.replace(/\.js$/, ".wasm");
    expect(fs.existsSync(jsPath)).toBe(true);
    expect(fs.existsSync(wasmPath)).toBe(true);
    expect(path.basename(jsPath)).toContain("lite-single");
  });

  it("provides jsdom environment with dialog showModal support", () => {
    const dlg = document.createElement("dialog");
    document.body.appendChild(dlg);
    dlg.showModal();
    expect(dlg.open).toBe(true);
    dlg.close();
    expect(dlg.open).toBe(false);
    dlg.remove();
  });
});
