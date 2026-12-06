import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

const require = createRequire(import.meta.url);

function stockfishAssetsPlugin(): Plugin {
  const stockfishPkg = require("stockfish") as { findEngine: (kind: string) => string };
  const jsPath = stockfishPkg.findEngine("lite-single");
  const wasmPath = jsPath.replace(/\.js$/, ".wasm");
  const jsName = path.basename(jsPath);
  const wasmName = path.basename(wasmPath);

  return {
    name: "stockfish-assets",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = req.url?.split("?")[0];
        if (url === `/stockfish/${jsName}`) {
          res.setHeader("Content-Type", "text/javascript; charset=utf-8");
          fs.createReadStream(jsPath).pipe(res);
          return;
        }
        if (url === `/stockfish/${wasmName}`) {
          res.setHeader("Content-Type", "application/wasm");
          fs.createReadStream(wasmPath).pipe(res);
          return;
        }
        next();
      });
    },
    generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: `stockfish/${jsName}`,
        source: fs.readFileSync(jsPath),
      });
      this.emitFile({
        type: "asset",
        fileName: `stockfish/${wasmName}`,
        source: fs.readFileSync(wasmPath),
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), stockfishAssetsPlugin()],
  server: {
    proxy: {
      "/api": {
        target: process.env.VITE_DEV_API_PROXY || "http://localhost:8080",
        changeOrigin: true,
      },
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    testTimeout: 15000,
  },
});
