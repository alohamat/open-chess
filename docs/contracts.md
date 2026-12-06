# Frontend & Backend Contracts

## System Overview
**open-chess** combines a browser-first React frontend (`frontend/`) with a Go + MongoDB REST backend (`backend/`). Chess rules, Stockfish WASM evaluation, and P2P gameplay run on the client, while player accounts, match history, and aggregated statistics persist in MongoDB with automatic `localStorage` offline fallback.

## Backend REST & MongoDB Contracts (Issue #23)

### Authentication & Session
- **Auth Mechanism**: `username` (`3..24` chars `[a-zA-Z0-9_-]`, case-insensitive uniqueness) + `password` (`6..72` chars, hashed with `bcrypt`).
- **Token**: Stateless `HS256` JWT sent via `Authorization: Bearer <token>` (30-day TTL, claims `sub = userId`, `username`).
- **Client Session Key (`localStorage`)**: `open-chess:auth-session` storing `{ token, user }`.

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
All error responses return `{ "error": "<mensagem em PT-BR>" }`.
- `GET /api/health` -> `200 OK`: `{ "status": "ok" }`
- `POST /api/auth/register` -> body `{ username, password }` -> `201 Created`: `{ token, user }` (`400` validation error, `409` duplicate username)
- `POST /api/auth/login` -> body `{ username, password }` -> `200 OK`: `{ token, user }` (`401` invalid credentials)
- `GET /api/me` (Bearer) -> `200 OK`: `{ user }`
- `GET /api/matches` (Bearer) -> `200 OK`: `{ matches, stats }` (up to 100 latest matches)
- `POST /api/matches` (Bearer) -> body `SavedMatch` -> `201 Created`: `{ match, stats }` (idempotent upsert by `id`)
- `POST /api/matches/sync` (Bearer) -> body `{ matches: SavedMatch[] }` -> `200 OK`: `{ matches, stats }` (idempotent batch upsert; preserves existing non-null accuracy in MongoDB if incoming entry has `accuracy: null`)
- `PATCH /api/matches/{id}/accuracy` (Bearer) -> body `{ white, black }` -> `200 OK`: `{ match, stats }` (`404` if unknown)
- `DELETE /api/matches/{id}` (Bearer) -> `200 OK`: `{ stats }` (`404` if unknown)
- `DELETE /api/matches` (Bearer) -> `200 OK`: `{ stats }`

## Active Client-Side Boundaries
- **Stockfish Web Worker Assets**:
  - `frontend/vite.config.ts` (`stockfishAssetsPlugin`) serves the `stockfish` `lite-single` `.js` and `.wasm` files at `/stockfish/<filename>` in development and emits them into `stockfish/` on build.
  - `frontend/src/chess/bot/stockfishEngine.ts` and `frontend/src/chess/review/analysisEngine.ts` communicate with Stockfish via Web Worker messages (UCI protocol).
- **Vite Dev API Proxy**:
  - `frontend/vite.config.ts` proxies `/api` to `VITE_DEV_API_PROXY` (defaults to `http://localhost:8080`). Production deployments can set `VITE_API_BASE_URL`.
- **Browser Storage (`localStorage`)**:
  - User preferences (board settings, coach settings, sound, theme), auth session (`open-chess:auth-session`), match history cache/fallback (`open-chess:match-history`), match history owner (`open-chess:match-history-owner`), offline deletion tombstones (`open-chess:pending-match-deletions`), current match snapshot (`open-chess:current-match`), and puzzle progress (`open-chess:puzzle-progress`).
  - Logging out clears `open-chess:match-history`, `open-chess:pending-match-deletions`, and `open-chess:match-history-owner` to prevent cross-account match leakage on subsequent sign-ins.
  - On reconnect/sync, pending offline deletions (`clearAll` and `deletedIds`) are reconciled via `DELETE /api/matches` and `DELETE /api/matches/{id}` (treating `404` as already reconciled) before `POST /api/matches/sync`.
  - API requests default to a 10-second timeout (`AbortSignal.timeout`), and `4xx` client/validation responses surface their server message without marking the backend as `"offline"`.
- **PGN Import/Export**:
  - Handled client-side in `frontend/src/chess/pgn.ts` using `chess.js`.

## Implemented Client-Side Contracts (Issue #21)
- **Private Rooms P2P Protocol (`frontend/src/chess/multiplayer/types.ts`, `peerTransport.ts`)**:
  - Transport: WebRTC DataChannel via `peerjs` (`open-chess-room-<CODE>` peer IDs), with invite URL `/?room=<CODE>`.
  - Messages (`RoomMessage` union): `hello`, `match-init`, `move`, `resign`, `timeout`, `draw-offer`, `draw-response`, `rematch-request`, `rematch-accept`, `leave`.
- **Local Match History (`frontend/src/chess/matchHistory.ts`)**:
  - Storage key: `open-chess:match-history` (JSON array of `SavedMatch`, capped at 100 entries), synchronized with `/api/matches` when signed in and used as standalone storage when guest or offline.

## Implemented Client-Side Contracts (Issue #22)
- **Curated Puzzle & Training Dataset (`frontend/src/chess/puzzles/puzzlesData.ts`)**:
  - Client-side static dataset of 27 categorized exercises across `beginner`, `intermediate`, and `advanced` levels, attributed to the Lichess Open Chess Puzzle Database (CC0 1.0) and public-domain classical studies.
- **Local Puzzle Progress (`frontend/src/chess/puzzles/puzzleEngine.ts`)**:
  - Storage key: `open-chess:puzzle-progress` (`Record<puzzleId, { solvedAt, attempts, usedHint }>`).
