import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { THEME_STORAGE_KEY, THEMES } from "./themes";

const INDEX_HTML_PATH = path.resolve(process.cwd(), "index.html");
const THEME_INIT_PATH = path.resolve(process.cwd(), "public/theme-init.js");

function loadBootstrapScript(): { html: string; code: string } {
  const html = fs.readFileSync(INDEX_HTML_PATH, "utf8");
  const code = fs.readFileSync(THEME_INIT_PATH, "utf8");
  return { html, code };
}

describe("index.html anti-FOUC theme bootstrap (#30, #37)", () => {
  const { html, code } = loadBootstrapScript();

  beforeEach(() => {
    localStorage.clear();
    delete document.documentElement.dataset.theme;
  });

  it("loads /theme-init.js synchronously without inline scripts for strict CSP", () => {
    expect(html).toMatch(/<script\s+src="\/theme-init\.js"\s*><\/script>/);
    expect(html).not.toMatch(/<script(?:\s[^>]*)?>\s*[^<\s]/);
  });

  it("recognizes and applies all 10 themes defined in themes.ts", () => {
    expect(THEMES).toHaveLength(10);

    for (const theme of THEMES) {
      delete document.documentElement.dataset.theme;
      localStorage.setItem(THEME_STORAGE_KEY, theme.id);
      new Function(code)();
      expect(document.documentElement.dataset.theme).toBe(theme.id);
    }
  });

  it("ignores unknown or invalid theme values", () => {
    localStorage.setItem(THEME_STORAGE_KEY, "nonexistent-theme");
    new Function(code)();
    expect(document.documentElement.dataset.theme).toBeUndefined();
  });
});
