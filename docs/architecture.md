# Architecture

This document describes the verified architecture of **open-chess**.

## Repository Layout
- `frontend/` - Vite + React 19 + TypeScript + Tailwind CSS v4 single-page application, plus production multi-stage `frontend/Dockerfile` and hardened Nginx reverse-proxy configuration (`frontend/nginx/default.conf`, `frontend/nginx/security-headers.conf`).
- `backend/` - Go HTTP/REST service with MongoDB persistence for player accounts, match history, and aggregated performance statistics, packaged via `backend/Dockerfile`.
- `docker-compose.yml` - Local development container orchestration for MongoDB 7 (`127.0.0.1:27017`) and the Go API (`127.0.0.1:8080`, with healthcheck).
- `docker-compose.prod.yml` & `.env.prod.example` - Production container topology orchestrating authenticated MongoDB 7, fail-closed Go API (`APP_ENV=production`), and non-root Nginx frontend reverse proxy on an internal bridge network (`open_chess_internal`).
- `.github/workflows/ci.yml` - Automated GitHub Actions CI pipeline running frontend lint/build/tests, Go `vet`/`-race`/MongoDB 7 integration tests, Docker Compose validation, and container image build/hardening checks.
- `README.md` - Root project overview, dev/prod quickstart, environment variables, and production deployment checklist.
- `docs/` - Engineering documentation (`docs/architecture.md`, `docs/contracts.md`).

## Backend Structure (`backend/`)
- **`cmd/server/main.go`**: Server entrypoint configuring fail-closed environment validation, structured `log/slog` logging, MongoDB connection (with redacted URI logging), indexes, JWT manager, HTTP server timeouts, and graceful shutdown.
- **`internal/config/`**: Environment configuration (`APP_ENV`, `PORT`, `MONGO_URI`, `MONGO_DB`, `JWT_SECRET`, `JWT_TTL`, `REFRESH_TTL`, `CORS_ORIGINS`, `TRUST_PROXY`, `TRUSTED_PROXY_HOPS`, `COOKIE_SECURE`) with fail-closed validation outside local development and wildcard CORS rejection.
- **`internal/model/`**: Domain types (`User`, `PlayerStats`, `Match`, `MatchAccuracy`, `MatchInput`, `RefreshToken`, `MatchCursor`) and input validation (including field length bounds).
- **`internal/stats/`**: Pure deterministic calculator (`ComputePlayerStats`) computing total games plus rated W/D/L, win rate (`%`), and average accuracy (`%`) across `bot` and `online` matches.
- **`internal/auth/`**: Password hashing (`bcrypt`), constant-time dummy `bcrypt` verification for unknown usernames, short-lived `HS256` JWT issuance/validation (`golang-jwt/jwt/v5`), and opaque refresh-token generation/SHA-256 hashing.
- **`internal/store/`**: `Store` interface with `MongoStore` (`go.mongodb.org/mongo-driver/v2`) and `MemoryStore` implementations. Manages users (including password updates and account deletion), rotating/revoked `refresh_tokens` (TTL index + family replay revocation), cursor-paginated matches, MongoDB `Ping` readiness, and per-user lock-serialized idempotent match mutations with MongoDB Aggregation Pipeline stats persistence.
- **`internal/httpapi/`**: Go `net/http` `ServeMux` REST handlers, proxy-safe IP/account/per-user sliding-window rate limiting, rotating `HttpOnly` refresh cookies with `Origin`/CSRF verification, credentialed CORS (rejecting `*`), strict JSON decoding (`http.MaxBytesReader` + trailing-token rejection), `/api/health` liveness and `/api/ready` readiness probes, security headers, panic recovery, structured `log/slog` HTTP access + error logging (`requestId`, `method`, `path`, `status`, `durationMs`), and Bearer token authentication middleware.

## Frontend Structure (`frontend/src/`)
- **`App.tsx`**: Defines client-side routes via `react-router-dom` wrapped in `AppLayout`, keeping `BoardPage` eager and lazy-loading secondary routes via `React.lazy` + `Suspense`:
  - `/` -> `BoardPage.tsx` (play local 2-player, vs-Bot, Coach Bot, online Private Rooms with clocks, Game Review, and automatic match/accuracy sync)
  - `/learn` -> `LearnPage.tsx` (interactive tactical puzzles & training exercises + PGN Game Review, persisting accuracy updates when opened from Profile)
  - `/settings` -> `SettingsPage.tsx` (board, piece sets, sound, coach, and theme settings)
  - `/profile` -> `ProfilePage.tsx` (account login/registration, synced player performance statistics, offline fallback status, and Match History with PGN download and Game Review)
- **`chess/`**: Core chess domain logic and state hooks:
  - `types.ts` - Shared match configuration, game status, bot status, and room state types.
  - `useChessGame.ts` - Core match orchestrator composing `useChessClock.ts`, `matchPersistence.ts`, `useBotPlayer.ts`, and `usePrivateRoom.ts`, alongside PGN/snapshot helpers (`pgn.ts`, `boardSnapshot.ts`).
  - `useChessClock.ts` & `clockStore.ts` - Clock state, 100 ms interval ticking, and remote clock/timeout validation isolated in `ClockStore` / `BoardClockContext` via `useSyncExternalStore` so `Board` does not re-render at 10 Hz.
  - `matchPersistence.ts` - `localStorage` serialization and restoration for in-progress local/bot matches (`open-chess:current-match`).
  - `useBotPlayer.ts` - Bot turn lifecycle, Coach stagger/pacing timers, abort cancellation, and Stockfish engine management.
  - `usePrivateRoom.ts` - Online P2P room connection lifecycle, message protocol validation/handling, transient disconnect recovery (`state-sync`), draw offers, and rematches.
  - `timeControl.ts` - Classic time control presets (Bullet, Blitz, Rapid, Untimed) and clock formatting.
  - `matchHistory.ts` - `localStorage` persistence for completed matches, review accuracy, and `computePlayerStats`.
  - `api/` - `types.ts`, `client.ts` (typed REST client for the Go backend), `authContext.ts`, and `AuthProvider.tsx` (in-memory access token + HttpOnly refresh cookie session, serialized clear/mutation sync queue, concurrent in-flight/failure tracking, automatic `online` recovery, and offline fallback).
  - `multiplayer/` - `types.ts` (room message protocol & invite code helpers) and `peerTransport.ts` (WebRTC P2P DataChannel via `peerjs` with configurable `VITE_ICE_SERVERS` STUN/TURN support, half-open handshake locking, and bounded guest auto-reconnect).
  - `bot/` - `stockfishEngine.ts` & `types.ts` for Bot opponent move generation.
  - `review/` - `analysisEngine.ts` (Stockfish `MultiPV 2` evaluation with bounded LRU FEN cache), `classification.ts` (10 move categories), `coachComments.ts`, `openingBook.ts` (lazily initialized on first lookup), `useGameReview.ts`, and `useReviewBoardController.ts` (shared game-review board navigation, keyboard shortcuts, ply/variation audio, variation promotions, and PGN export notice reused by `BoardPage.tsx` and `LearnPage.tsx`).
  - `puzzles/` - `types.ts`, `puzzlesData.ts` (curated CC0 1.0 / public-domain tactics, openings, and endgames), and `puzzleEngine.ts` (move validation, solution replay, filtering, local-only `localStorage` progress).
  - `boardSettings.ts` (`useAutoFlip2P` reactive external store), `pieceSets.ts`, `pieces.ts`, `BoardProvider.tsx`, `boardContext.ts`, `CoachSettingsProvider.tsx`, `coachSettingsContext.ts` - Configuration and context providers.
- **`components/`**: Reusable UI components:
  - `Board.tsx` - Accessible `role="grid"` chessboard composed with `boardArrows.ts` (SVG arrow geometry & coordinate mapping), `useBoardInteraction.ts` (pointer drag, right-click annotations, premoves, move animations, and roving `tabIndex` keyboard navigation), and `BoardOverlays.tsx` (SVG arrow layers, classification badge overlay, and drag ghost).
  - `ChessClock.tsx`, `EvaluationBar.tsx`, `GameReviewPanel.tsx`, `PuzzleTrainer.tsx`, `CoachCard.tsx`, `MatchSetupPanel.tsx`, `MatchHistoryList.tsx`, `MaterialBar.tsx`, `ClassificationBadge.tsx`, `PromotionDialog.tsx`, `PieceIcon.tsx`.
- **`layout/`**: `AppLayout.tsx` and `icons.tsx`.
- **`audio/` & `theme/`**: Sound effects and theme definitions (`ThemeProvider.tsx` + `themeContext.ts`, paired with synchronous external `frontend/public/theme-init.js` anti-FOUC bootstrap for strict CSP compliance without inline scripts).

## Stockfish WASM Integration
Configured in `frontend/vite.config.ts` via `stockfishAssetsPlugin()`:
- Resolves `lite-single` engine `.js` and `.wasm` files from the `stockfish` npm package.
- Serves them at `/stockfish/<filename>` during `vite` dev and emits them as bundle assets during `vite build`.
- Both `chess/bot/stockfishEngine.ts` and `chess/review/analysisEngine.ts` run Stockfish in Web Workers so engine evaluation never blocks the UI thread.

## Testing & Quality
- **Frontend**: Vitest (`jsdom` environment) with `@testing-library/react`, `@testing-library/jest-dom`, `oxlint`, and `tsc -b`.
- **Backend**: Go `testing` + `httptest` (`go test ./...`) and live MongoDB integration tests (`TEST_MONGO_URI`).
