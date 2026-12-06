import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const NGINX_DEFAULT_CONF = path.resolve(process.cwd(), "nginx/default.conf");
const NGINX_HEADERS_CONF = path.resolve(process.cwd(), "nginx/security-headers.conf");
const FRONTEND_DOCKERFILE = path.resolve(process.cwd(), "Dockerfile");

describe("production frontend container & Nginx configuration (#37)", () => {
  const defaultConf = fs.readFileSync(NGINX_DEFAULT_CONF, "utf8");
  const headersConf = fs.readFileSync(NGINX_HEADERS_CONF, "utf8");
  const dockerfile = fs.readFileSync(FRONTEND_DOCKERFILE, "utf8");

  it("uses a multi-stage Node -> non-root Nginx build", () => {
    expect(dockerfile).toMatch(/FROM node:24-alpine AS builder/);
    expect(dockerfile).toMatch(/RUN npm ci/);
    expect(dockerfile).toMatch(/RUN npm run build/);
    expect(dockerfile).toMatch(/FROM nginxinc\/nginx-unprivileged:1\.27-alpine AS runtime/);
    expect(dockerfile).toMatch(/USER 101/);
  });

  it("configures SPA history fallback, gzip compression, and immutable asset/stockfish caching", () => {
    expect(defaultConf).toContain("try_files $uri $uri/ /index.html;");
    expect(defaultConf).toContain("gzip on;");
    expect(defaultConf).toContain("application/wasm");
    expect(defaultConf).toMatch(
      /location \^~ \/assets\/[\s\S]*?immutable/,
    );
    expect(defaultConf).toMatch(
      /location ~\* \^\/stockfish\/\.\+\\\.wasm\$[\s\S]*?application\/wasm[\s\S]*?immutable/,
    );
    expect(defaultConf).toMatch(
      /location ~\* \^\/stockfish\/\.\+\\\.js\$[\s\S]*?immutable/,
    );
  });

  it("proxies /api/ to the Go backend and overwrites X-Forwarded-For with $remote_addr", () => {
    expect(defaultConf).toMatch(/location \^~ \/api\/[\s\S]*?http:\/\/backend:8080/);
    expect(defaultConf).toContain("proxy_set_header X-Forwarded-For $remote_addr;");
    expect(defaultConf).toContain("proxy_set_header X-Real-IP $remote_addr;");
  });

  it("includes security-headers.conf in every location block that sets add_header", () => {
    const locationBlocks = [...defaultConf.matchAll(/location\s+[^{]+\{([\s\S]*?)\n    \}/g)];
    expect(locationBlocks.length).toBeGreaterThanOrEqual(8);
    for (const [, body] of locationBlocks) {
      if (body.includes("add_header ")) {
        expect(body).toContain("include /etc/nginx/snippets/security-headers.conf;");
      }
    }
  });

  it("defines strict security headers and CSP compatible with Stockfish WASM and PeerJS", () => {
    expect(headersConf).toContain('X-Content-Type-Options "nosniff"');
    expect(headersConf).toContain('X-Frame-Options "DENY"');
    expect(headersConf).toContain('Referrer-Policy "no-referrer"');
    expect(headersConf).toContain("script-src 'self' 'wasm-unsafe-eval'");
    expect(headersConf).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    expect(headersConf).not.toMatch(/script-src[^;]*'unsafe-eval'/);
    expect(headersConf).toContain("worker-src 'self'");
    expect(headersConf).toContain("https://0.peerjs.com");
    expect(headersConf).toContain("wss://0.peerjs.com");
    expect(headersConf).toContain("img-src 'self' data:");
    expect(headersConf).toContain("frame-ancestors 'none'");
    expect(headersConf).toContain("object-src 'none'");
  });
});
