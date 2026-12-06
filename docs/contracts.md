# Frontend & Backend Contracts

## System Overview
**open-chess** combines a browser-first React frontend (`frontend/`) with a Go + MongoDB REST backend (`backend/`). Chess rules, Stockfish WASM evaluation, and P2P gameplay run on the client, while player accounts, match history, and aggregated statistics persist in MongoDB with automatic `localStorage` offline fallback.

## Backend REST & MongoDB Contracts (Issue #23)

### Authentication & Session
- **Auth Mechanism**: `username` (`3..24` chars `[a-zA-Z0-9_-]`, case-insensitive uniqueness) + `password` (`6..72` chars, hashed with `bcrypt`).
- **Fail-Closed Secret Policy**: Outside local dev environments (`APP_ENV` not in `development`/`dev`/`local`/`test`), the backend refuses to start if `JWT_SECRET` is unset, matches the default dev/example placeholder, or is shorter than 32 characters.
- **Token**: Stateless `HS256` JWT sent via `Authorization: Bearer <token>` (configurable via `JWT_TTL`, default 30 days, claims `sub = userId`, `username`).
- **Timing Attack & Brute-Force Protection**:
  - `POST /api/auth/login` executes a dummy `bcrypt` comparison at `bcrypt.DefaultCost` when the username does not exist so unknown-account latency matches invalid-password latency.
  - Sliding-window rate limiting enforces per-IP limits on `POST /api/auth/register` (10 req/min) and `POST /api/auth/login` (20 req/min), plus per-account limits on `POST /api/auth/login` (10 req/min, case-insensitive username). Exceeded requests return `429 Too Many Requests` with `Retry-After`. `X-Forwarded-For`/`X-Real-IP` are only honored when `TRUST_PROXY=true`.
- **Client Session Key (`localStorage`)**: `open-chess:auth-session` storing `{ token, user }`.
- **Session Storage Security Evaluation (`localStorage` vs `HttpOnly` Cookies)**:
  - *Current state*: Stateless Bearer JWT in `localStorage` avoids CSRF exposure and works with zero-config cross-origin/offline dev setups, but remains readable by JavaScript if an XSS vulnerability is ever introduced, and tokens cannot be revoked server-side before `JWT_TTL`.
  - *Recommended production evolution (follow-up)*: Migrate to short-lived access tokens (`15m`) + rotating `HttpOnly; Secure; SameSite=Lax` refresh cookies backed by a MongoDB `refresh_tokens` collection (hashed token IDs with `revokedAt` and TTL index), paired with `POST /api/auth/refresh`, `POST /api/auth/logout` revocation, `Access-Control-Allow-Credentials: true` (rejecting wildcard `*` origins), and CSRF double-submit or `Origin` verification on state-changing endpoints. In the interim, operators can tighten `JWT_TTL` immediately via environment configuration.

### MongoDB Collections (`open_chess`)
- **`users`**:
  - `_id`: `ObjectID` (serialized as `id`)
  - `username`: `string`
  - `usernameLower`: `string` (unique index `{ usernameLower: 1 }`)
  - `passwordHash`: `string` (never serialized in JSON)
  - `stats`: `PlayerStats` subdocument persisted on every match mutation:
    - `totalGames`: `int` (all saved matches across `local`, `bot`, and `online`)
    - `ratedGames`: `int` (personal games where `mode` is `"bot"` or `"online"`)
    - `wins`, `draws`, `losses`: `int` (computed over `bot` + `online` matches from `playerColor` perspective)
    - `winRate`: `float64` (`0..100`, 1 decimal place; `0` when `ratedGames == 0`)
    - `averageAccuracy`: `float64 | null` (`0..100`, 1 decimal place over reviewed `bot` + `online` matches for `playerColor`; `null` when `reviewedGames == 0`)
    - `reviewedGames`: `int`
  - `createdAt`, `updatedAt`: `Date`
- **`matches`**:
  - `_id`: `ObjectID`
  - `userId`: `ObjectID`
  - `clientMatchId`: `string` (serialized as `id`; unique compound index `{ userId: 1, clientMatchId: 1 }` + query index `{ userId: 1, playedAt: -1 }`)
  - `playedAt`: `Date` (ISO 8601 in JSON)
  - `mode`: `"local" | "bot" | "online"`
  - `opponentLabel`, `playerColor` (`"w" | "b"`), `whiteName`, `blackName`, `result` (`"1-0" | "0-1" | "1/2-1/2"`), `resultReason`, `timeControl`: `string`
  - `movesCount`: `int`
  - `accuracy`: `{ white: float64 | null, black: float64 | null } | null`
  - `pgn`: `string`
  - `createdAt`, `updatedAt`: `Date`

### REST Endpoints (`backend/internal/httpapi/server.go`)
All responses include security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`). Panics are recovered with `500` JSON responses and logged with `log/slog`, along with all internal/database `500` errors. Request JSON decoding binds `http.MaxBytesReader(w, r.Body, 2 MiB)` (`413` on oversized bodies) and rejects trailing JSON tokens (`400`).

All error responses return `{ "error": "<mensagem em PT-BR>" }`.
- `GET /api/health` -> `200 OK`: `{ "status": "ok" }`
- `POST /api/auth/register` -> body `{ username, password }` -> `201 Created`: `{ token, user }` (`400` validation error, `409` duplicate username, `429` rate limited)
- `POST /api/auth/login` -> body `{ username, password }` -> `200 OK`: `{ token, user }` (`401` invalid credentials with constant-time dummy bcrypt for unknown users, `429` rate limited)
- `GET /api/me` (Bearer) -> `200 OK`: `{ user }`
- `GET /api/matches` (Bearer) -> `200 OK`: `{ matches, stats }` (up to 100 latest matches)
- `POST /api/matches` (Bearer) -> body `SavedMatch` -> `201 Created`: `{ match, stats }` (idempotent upsert by `id`; field length limits: `PGN <= 65536`, `OpponentLabel <= 120`, `WhiteName`/`BlackName <= 80`, `ResultReason <= 120`, `TimeControl <= 64`)
- `POST /api/matches/sync` (Bearer) -> body `{ matches: SavedMatch[] }` -> `200 OK`: `{ matches, stats }` (max `100` matches per batch; idempotent batch upsert; preserves existing non-null accuracy in MongoDB if incoming entry has `accuracy: null`)
- `PATCH /api/matches/{id}/accuracy` (Bearer) -> body `{ white, black }` -> `200 OK`: `{ match, stats }` (`404` if unknown)
- `DELETE /api/matches/{id}` (Bearer) -> `200 OK`: `{ stats }` (`404` if unknown)
- `DELETE /api/matches` (Bearer) -> `200 OK`: `{ stats }`

## Active Client-Side Boundaries
- **Stockfish Web Worker Assets**:
  - `frontend/vite.config.ts` (`stockfishAssetsPlugin`) serves the `stockfish` `lite-single` `.js` and `.wasm` files at `/stockfish/<filename>` in development and emits them into `stockfish/` on build.
  - `frontend/src/chess/bot/stockfishEngine.ts` and `frontend/src/chess/review/analysisEngine.ts` communicate with Stockfish via Web Worker messages (UCI protocol).
- **Vite Dev API Proxy & Production Nginx Reverse Proxy (`frontend/nginx/default.conf`, `frontend/nginx/security-headers.conf`)**:
  - In development, `frontend/vite.config.ts` proxies `/api` to `VITE_DEV_API_PROXY` (defaults to `http://localhost:8080`). Production deployments can set `VITE_API_BASE_URL` or rely on the same-origin Nginx reverse proxy in `frontend/Dockerfile` (`nginxinc/nginx-unprivileged:1.27-alpine`, UID `101`, port `8080`).
  - Nginx serves the SPA with history fallback (`try_files $uri $uri/ /index.html`), gzip compression, `Cache-Control: public, max-age=31536000, immutable` for `/assets/*` and `/stockfish/*.{js,wasm}` (explicit `application/wasm` MIME type), `Cache-Control: no-cache` for `/index.html` and `/theme-init.js`, and `GET /healthz` for container healthchecks.
  - `/api/` requests are proxied to `http://backend:8080` over the internal Docker bridge network (`open_chess_internal`), overwriting `X-Real-IP` and `X-Forwarded-For` with `$remote_addr` (matching backend `TRUST_PROXY=true` rate-limiting assumptions) and returning `Cache-Control: no-store`.
  - All responses include strict security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, `Cross-Origin-Opener-Policy: same-origin`) and a `Content-Security-Policy` allowing Stockfish WASM workers (`script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; child-src 'self'`), external anti-FOUC `/theme-init.js` (no `'unsafe-inline'` in `script-src`), inline SVG/theme data URIs (`img-src 'self' data:`), and PeerJS cloud signaling (`connect-src 'self' https://0.peerjs.com wss://0.peerjs.com https://*.peerjs.com wss://*.peerjs.com`). Deployments using a custom `VITE_PEER_HOST` must add that origin to `connect-src`.
- **Browser Storage (`localStorage`)**:
  - User preferences (board settings, coach settings, sound, theme), auth session (`open-chess:auth-session`), match history cache/fallback (`open-chess:match-history`), match history owner (`open-chess:match-history-owner`), offline deletion tombstones (`open-chess:pending-match-deletions`), current match snapshot (`open-chess:current-match`, managed by `frontend/src/chess/matchPersistence.ts`), and puzzle progress (`open-chess:puzzle-progress`, local-only).
  - Logging out clears `open-chess:match-history`, `open-chess:pending-match-deletions`, and `open-chess:match-history-owner` to prevent cross-account match leakage on subsequent sign-ins.
  - On reconnect/sync, pending offline deletions (`clearAll` and `deletedIds`) are reconciled via `DELETE /api/matches` and `DELETE /api/matches/{id}` (treating `404` as already reconciled) before `POST /api/matches/sync`.
  - API requests default to a 10-second timeout (`AbortSignal.timeout`), and `4xx` client/validation responses surface their server message without marking the backend as `"offline"`.
- **PGN Import/Export**:
  - Handled client-side in `frontend/src/chess/pgn.ts` using `chess.js`.

## Implemented Client-Side Contracts (Issue #21 & #29)
- **Private Rooms P2P Protocol (`frontend/src/chess/multiplayer/types.ts`, `peerTransport.ts`, `usePrivateRoom.ts`, `useChessClock.ts`)**:
  - Transport: WebRTC DataChannel via `peerjs` (`open-chess-room-<CODE>` peer IDs), with invite URL `/?room=<CODE>`. Optional self-hosted signaling server settings can be configured via `VITE_PEER_HOST`, `VITE_PEER_PORT`, `VITE_PEER_PATH`, and `VITE_PEER_SECURE` (defaults to the PeerJS cloud server when unset).
  - Room Codes: 6-character codes generated via `crypto.getRandomValues()` with unbiased rejection sampling.
  - Messages (`RoomMessage` union): `hello`, `match-init`, `move`, `resign`, `timeout`, `draw-offer`, `draw-response`, `rematch-request`, `rematch-accept`, `leave`.
  - Protocol Validation & Authority:
    - `isRoomMessage` performs per-message-type runtime schema validation (`chess.js` `validateFen`, algebraic squares, promotion piece enum, finite bounded clock values, valid `Color`/`RoomRole`/`TimeControl`) in both `peerTransport.ts` and `usePrivateRoom.ts`.
    - `usePrivateRoom.ts` and `useChessClock.ts` enforce role and lifecycle preconditions (`hello` host-only pre-match; `match-init` guest-only pre-match; `rematch-accept` guest-only post-match after local rematch request; `resign` and `draw-offer` restricted to opponent color; `draw-response` requires pending local `drawOfferSent`; `move` requires opponent's turn and never overwrites the local player's clock; `timeout` requires enabled clock, active flagged side, and remaining local time within tolerance).
- **Local Match History (`frontend/src/chess/matchHistory.ts`)**:
  - Storage key: `open-chess:match-history` (JSON array of `SavedMatch`, capped at 100 entries), synchronized with `/api/matches` when signed in and used as standalone storage when guest or offline.

## Implemented Client-Side Contracts (Issue #22 & #31)
- **Curated Puzzle & Training Dataset (`frontend/src/chess/puzzles/puzzlesData.ts`)**:
  - Client-side static dataset of 27 categorized exercises across `beginner`, `intermediate`, and `advanced` levels, attributed to the Lichess Open Chess Puzzle Database (CC0 1.0) and public-domain classical studies.
- **Local-Only Puzzle Progress (`frontend/src/chess/puzzles/puzzleEngine.ts`)**:
  - Storage key: `open-chess:puzzle-progress` (`Record<puzzleId, { solvedAt, attempts, usedHint }>`).
  - **Account Parity Decision (Explicitly Local-Only)**: Puzzle progress is intentionally **not** synchronized to MongoDB. Puzzles are a static client-side training dataset whose completion markers are independent of competitive match history and rated `PlayerStats`. Keeping `open-chess:puzzle-progress` local-only ensures instant offline practice without adding backend endpoints or conflict-resolution complexity, and signing out preserves device-local training progress.
