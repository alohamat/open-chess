# Frontend & Backend Contracts

## System Overview
**open-chess** combines a browser-first React frontend (`frontend/`) with a Go + MongoDB REST backend (`backend/`). Chess rules, Stockfish WASM evaluation, and P2P gameplay run on the client, while player accounts, match history, and aggregated statistics persist in MongoDB with automatic `localStorage` offline fallback.

## Backend REST & MongoDB Contracts (Issues #23 & #38)

### Authentication & Session
- **Auth Mechanism**: `username` (`3..24` chars `[a-zA-Z0-9_-]`, case-insensitive uniqueness) + `password` (`6..72` chars, hashed with `bcrypt`).
- **Fail-Closed Secret Policy**: Outside local dev environments (`APP_ENV` not in `development`/`dev`/`local`/`test`), the backend refuses to start if `JWT_SECRET` is unset, matches the default dev/example placeholder, or is shorter than 32 characters.
- **Short-Lived Access Token + Rotating `HttpOnly` Refresh Cookies**:
  - **Access Token**: Short-lived `HS256` JWT sent via `Authorization: Bearer <token>` (configurable via `JWT_TTL`, default `15m`, standard `sub = userId` via `jwt.RegisteredClaims.Subject` + `username`). Held strictly in browser memory (never persisted to `localStorage`).
  - **Refresh Cookie**: Rotating opaque 256-bit random token stored in an `HttpOnly; SameSite=Lax` cookie named `open_chess_refresh` scoped to `Path=/api/auth` (configurable via `REFRESH_TTL`, default `720h` / 30 days). `Secure` is enabled automatically in production (`COOKIE_SECURE` defaults to `true` outside local dev) and whenever the request arrives over HTTPS (`r.TLS != nil` or `X-Forwarded-Proto: https` when `TRUST_PROXY=true`).
  - **Server-Side Persistence & Replay Detection**: Only SHA-256 hashes (`tokenHash`) are stored in MongoDB `refresh_tokens` with a TTL index on `expiresAt`, `familyId`, `revokedAt`, and `replacedByHash`. Every `POST /api/auth/refresh` atomically rotates the token; replaying an already-revoked token invalidates the entire `familyId` and returns `401 Unauthorized`.
  - **CORS & CSRF Protection**: `Access-Control-Allow-Credentials: true` is emitted only for explicitly allowlisted `CORS_ORIGINS` (wildcard `*` origins are rejected in both config validation and HTTP middleware). Cookie-authenticated endpoints (`POST /api/auth/refresh`, `POST /api/auth/logout`) enforce `Origin` / `Referer` allowlist or same-origin verification and `Sec-Fetch-Site` checks, returning `403 Forbidden` on untrusted or missing origins.
- **Timing Attack, Brute-Force & Write Flood Protection**:
  - `POST /api/auth/login` executes a dummy `bcrypt` comparison at `bcrypt.DefaultCost` when the username does not exist so unknown-account latency matches invalid-password latency.
  - Sliding-window rate limiting enforces per-IP limits on `POST /api/auth/register` (10 req/min), `POST /api/auth/login` (20 req/min), and `POST /api/auth/refresh` (30 req/min), per-account limits on `POST /api/auth/login` (10 req/min, case-insensitive username), and per-user limits on authenticated write endpoints (`POST /api/matches`, `POST /api/matches/sync`, `PATCH /api/matches/{id}/accuracy`, `DELETE /api/matches*`, `PATCH /api/me/password`, `DELETE /api/me`; 60 req/min). Exceeded requests return `429 Too Many Requests` with `Retry-After`.
  - **Proxy-Safe Client IP Extraction**: `X-Forwarded-For` / `X-Real-IP` are only honored when `TRUST_PROXY=true`. When enabled, `clientIP` extracts the **rightmost** untrusted hop from `X-Forwarded-For` using `TRUSTED_PROXY_HOPS` (default `1`) so forged leftmost headers cannot bypass IP rate limits.
- **Client Session Metadata Key (`localStorage`)**: `open-chess:auth-session` stores `{ user }` metadata only (never the JWT `token`) for instant hydration and offline fallback. On page reload, `AuthProvider` obtains an in-memory access token via `POST /api/auth/refresh`, and transparently refreshes + retries once on `401` expiry during active sessions.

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
  - `clientMatchId`: `string` (serialized as `id`; unique compound index `{ userId: 1, clientMatchId: 1 }` + pagination index `{ userId: 1, playedAt: -1, clientMatchId: -1 }`)
  - `playedAt`: `Date` (ISO 8601 in JSON)
  - `mode`: `"local" | "bot" | "online"`
  - `opponentLabel`, `playerColor` (`"w" | "b"`), `whiteName`, `blackName`, `result` (`"1-0" | "0-1" | "1/2-1/2"`), `resultReason`, `timeControl`: `string`
  - `movesCount`: `int`
  - `accuracy`: `{ white: float64 | null, black: float64 | null } | null`
  - `pgn`: `string`
  - `createdAt`, `updatedAt`: `Date`
- **`refresh_tokens`**:
  - `_id`: `ObjectID`
  - `userId`: `ObjectID` (index `{ userId: 1 }`)
  - `tokenHash`: `string` (SHA-256 hex digest; unique index `{ tokenHash: 1 }`)
  - `familyId`: `string` (index `{ familyId: 1 }`)
  - `expiresAt`: `Date` (TTL index `{ expiresAt: 1 }` with `expireAfterSeconds: 0`)
  - `revokedAt`: `Date | null`
  - `replacedByHash`: `string` (optional)
  - `createdAt`: `Date`
- **Stats Concurrency & Transaction Compatibility**:
  - `MongoStore` serializes same-user match mutations (`UpsertMatch`, `SyncMatches`, `UpdateMatchAccuracy`, `DeleteMatch`, `ClearMatches`, `DeleteUser`) and their stats aggregation + persistence via a reference-counted in-process per-user lock (`keyedMutex`), preventing stale-stats write interleaving on standalone MongoDB without blocking unrelated users.
  - Because standalone MongoDB instances do not support multi-document ACID transactions, horizontal multi-instance backend deployments should run MongoDB as a replica set and wrap match mutations + stats recomputation in a MongoDB session transaction if multiple API replicas serve concurrent writes for the same account.

### REST Endpoints (`backend/internal/httpapi/server.go`)
All responses include security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`) and `X-Request-Id`. Every HTTP request emits a structured `log/slog` access log (`requestId`, `method`, `path`, `status`, `durationMs`) without logging authorization headers, cookies, or secrets. Panics are recovered with `500` JSON responses and logged with `log/slog`, along with all internal/database `500` errors. Request JSON decoding binds `http.MaxBytesReader(w, r.Body, 2 MiB)` (`413` on oversized bodies) and rejects trailing JSON tokens (`400`).

All error responses return `{ "error": "<mensagem em PT-BR>" }`.
- `GET /api/health` -> `200 OK`: `{ "status": "ok" }` (lightweight liveness probe)
- `GET /api/ready` -> `200 OK`: `{ "status": "ok" }` or `503 Service Unavailable`: `{ "status": "unavailable", "error": "Banco de dados indisponível." }` (executes bounded 3s MongoDB `Ping`)
- `POST /api/auth/register` -> body `{ username, password }` -> `201 Created`: `{ token, user }` + `Set-Cookie: open_chess_refresh` (`400` validation error, `409` duplicate username, `429` rate limited)
- `POST /api/auth/login` -> body `{ username, password }` -> `200 OK`: `{ token, user }` + `Set-Cookie: open_chess_refresh` (`401` invalid credentials with constant-time dummy bcrypt for unknown users, `429` rate limited)
- `POST /api/auth/refresh` (Cookie + Origin/CSRF) -> `200 OK`: `{ token, user }` + rotated `Set-Cookie: open_chess_refresh` (`401` invalid/expired/replayed cookie, `403` untrusted origin, `429` rate limited)
- `POST /api/auth/logout` (Cookie + Origin/CSRF) -> `200 OK`: `{ "status": "ok" }` + server-side refresh token revocation + cleared `open_chess_refresh` cookie (`403` untrusted origin)
- `GET /api/me` (Bearer) -> `200 OK`: `{ user }`
- `PATCH /api/me/password` (Bearer) -> body `{ currentPassword, newPassword }` -> `200 OK`: `{ "status": "ok" }` (verifies `currentPassword` with `bcrypt` — `403` on mismatch — updates hash, revokes all user refresh tokens, and clears refresh cookie; `429` rate limited)
- `DELETE /api/me` (Bearer) -> body `{ password }` -> `200 OK`: `{ "status": "ok" }` (verifies `password` with `bcrypt` — `403` on mismatch — deletes user, matches, and refresh tokens, and clears refresh cookie; `429` rate limited)
- `GET /api/matches` (Bearer) -> query params `limit` (`1..100`, default `100`) and `cursor` or `before` (opaque base64url `{ playedAt, id }` cursor or RFC3339 timestamp) -> `200 OK`: `{ matches, stats, nextCursor, hasMore }` (`400` on invalid `limit`/`cursor`)
- `POST /api/matches` (Bearer) -> body `SavedMatch` -> `201 Created`: `{ match, stats }` (idempotent upsert by `id`; field length limits: `PGN <= 65536`, `OpponentLabel <= 120`, `WhiteName`/`BlackName <= 80`, `ResultReason <= 120`, `TimeControl <= 64`; `429` rate limited)
- `POST /api/matches/sync` (Bearer) -> body `{ matches: SavedMatch[] }` -> `200 OK`: `{ matches, stats, nextCursor, hasMore }` (max `100` matches per batch; idempotent batch upsert; preserves existing non-null accuracy in MongoDB if incoming entry has `accuracy: null`; `429` rate limited)
- `PATCH /api/matches/{id}/accuracy` (Bearer) -> body `{ white, black }` -> `200 OK`: `{ match, stats }` (`404` if unknown, `429` rate limited)
- `DELETE /api/matches/{id}` (Bearer) -> `200 OK`: `{ stats }` (`404` if unknown, `429` rate limited)
- `DELETE /api/matches` (Bearer) -> `200 OK`: `{ stats }` (`429` rate limited)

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
  - User preferences (board settings including `open-chess:auto-flip-2p` via reactive `useSyncExternalStore` hook `useAutoFlip2P`, coach settings, sound, theme), auth session (`open-chess:auth-session`), match history cache/fallback (`open-chess:match-history`), match history owner (`open-chess:match-history-owner`), offline deletion tombstones (`open-chess:pending-match-deletions`), current match snapshot (`open-chess:current-match`, managed by `frontend/src/chess/matchPersistence.ts`), and puzzle progress (`open-chess:puzzle-progress`, local-only).
  - **In-Progress Match Clock Reload Behavior (`open-chess:current-match`)**: `PersistedClock` stores `{ enabled, whiteMs, blackMs, incrementMs, activeColor }` (without wall-clock `savedAt`). Local and vs-Bot clocks intentionally **pause** while the browser tab is closed or reloaded; restoring the persisted match resumes ticking from the exact saved `whiteMs` / `blackMs` for the current `game.turn()` without penalizing away time. Undoing a move immediately synchronizes `activeColor` with `game.turn()`.
  - Logging out clears `open-chess:match-history`, `open-chess:pending-match-deletions`, and `open-chess:match-history-owner` to prevent cross-account match leakage on subsequent sign-ins.
  - **Sync Queue Ordering & Offline Recovery (`frontend/src/chess/api/AuthProvider.tsx`)**:
    - Per-match mutations (`POST /api/matches`, `PATCH /api/matches/{id}/accuracy`, `DELETE /api/matches/{id}`) are serialized per `matchId`.
    - `clearAllMatches` (`DELETE /api/matches`) uses a global barrier + clear-epoch guard so in-flight per-match mutations settle before `DELETE /api/matches` executes (preventing resurrected matches or stale stats overwrites) and post-clear mutations wait for the clear barrier to finish.
    - `AuthProvider` tracks concurrent in-flight sync counts and sticky offline failures before transitioning global `syncStatus` to `"synced"`, and subscribes to `window` `"online"` events to automatically trigger `syncNow()` when recovering from `"offline"` state.
    - On reconnect/sync, pending offline deletions (`clearAll` and `deletedIds`) are reconciled via `DELETE /api/matches` and `DELETE /api/matches/{id}` (treating `404` as already reconciled) before `POST /api/matches/sync`.
  - API requests default to a 10-second timeout (`AbortSignal.timeout`), and `4xx` client/validation responses surface their server message without marking the backend as `"offline"`.
- **PGN Import/Export**:
  - Handled client-side in `frontend/src/chess/pgn.ts` using `chess.js`.

## Implemented Client-Side Contracts (Issue #21, #29 & #39)
- **Private Rooms P2P Protocol (`frontend/src/chess/multiplayer/types.ts`, `peerTransport.ts`, `usePrivateRoom.ts`, `useChessClock.ts`)**:
  - Transport: WebRTC DataChannel via `peerjs` (`open-chess-room-<CODE>` peer IDs), with invite URL `/?room=<CODE>`. Optional self-hosted signaling server settings can be configured via `VITE_PEER_HOST`, `VITE_PEER_PORT`, `VITE_PEER_PATH`, and `VITE_PEER_SECURE` (defaults to the PeerJS cloud server when unset). Optional WebRTC STUN/TURN relays can be configured via `VITE_ICE_SERVERS` (JSON `RTCIceServer[]`/object or comma-separated `stun:`/`turn:` URLs passed into PeerJS `config.iceServers`).
  - Room Codes: 6-character codes generated via `crypto.getRandomValues()` with unbiased rejection sampling.
  - Handshake & Reconnect Resilience:
    - The host reserves the single connection slot as soon as an incoming DataConnection arrives (even while half-open before `conn.open === true`), rejecting competing guests until the active connection closes or errors.
    - When a transient WebRTC drop occurs mid-match (without a prior `leave` message), both sides pause clocks and mark the room as awaiting resync; the guest automatically retries with bounded backoff (and users can trigger explicit reconnect via `reconnectPrivateRoom()`). Upon reconnect, the guest sends `hello` and the host responds with an authoritative `state-sync` carrying FEN, PGN, and paused clocks so play resumes cleanly.
  - Messages (`RoomMessage` union): `hello`, `match-init`, `state-sync`, `move`, `resign`, `timeout`, `draw-offer`, `draw-response`, `rematch-request`, `rematch-accept`, `leave`.
  - Protocol Validation & Authority:
    - `isRoomMessage` performs per-message-type runtime schema validation (`chess.js` `validateFen`, bounded PGN length, algebraic squares, promotion piece enum, finite bounded clock values, valid `Color`/`RoomRole`/`TimeControl`) in both `peerTransport.ts` and `usePrivateRoom.ts`.
    - `usePrivateRoom.ts` and `useChessClock.ts` enforce role and lifecycle preconditions (`hello` host-only pre-match or after an observed mid-match disconnect; `match-init` guest-only pre-match; `state-sync` guest-only after an observed disconnect with matching `hostColor`, `timeControl`, and valid FEN/PGN; `rematch-accept` guest-only post-match after local rematch request; `resign` and `draw-offer` restricted to opponent color; `draw-response` requires pending local `drawOfferSent`; `move` requires opponent's turn and never overwrites the local player's clock; `timeout` requires enabled clock, active flagged side, and remaining local time within tolerance).
- **Local Match History (`frontend/src/chess/matchHistory.ts`)**:
  - Storage key: `open-chess:match-history` (JSON array of `SavedMatch`, capped at 100 entries), synchronized with `/api/matches` when signed in and used as standalone storage when guest or offline.

## Implemented Client-Side Contracts (Issue #22 & #31)
- **Curated Puzzle & Training Dataset (`frontend/src/chess/puzzles/puzzlesData.ts`)**:
  - Client-side static dataset of 27 categorized exercises across `beginner`, `intermediate`, and `advanced` levels, attributed to the Lichess Open Chess Puzzle Database (CC0 1.0) and public-domain classical studies.
- **Local-Only Puzzle Progress (`frontend/src/chess/puzzles/puzzleEngine.ts`)**:
  - Storage key: `open-chess:puzzle-progress` (`Record<puzzleId, { solvedAt, attempts, usedHint }>`).
  - **Account Parity Decision (Explicitly Local-Only)**: Puzzle progress is intentionally **not** synchronized to MongoDB. Puzzles are a static client-side training dataset whose completion markers are independent of competitive match history and rated `PlayerStats`. Keeping `open-chess:puzzle-progress` local-only ensures instant offline practice without adding backend endpoints or conflict-resolution complexity, and signing out preserves device-local training progress.
