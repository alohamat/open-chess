# Frontend & Backend Contracts

## Current Status: Frontend-Only
There is **no backend service** in the repository today (`backend/` does not exist). All application logic, chess rules, engine evaluation, and settings persistence run entirely in the browser.

## Active Client-Side Boundaries
- **Stockfish Web Worker Assets**:
  - `frontend/vite.config.ts` (`stockfishAssetsPlugin`) serves the `stockfish` `lite-single` `.js` and `.wasm` files at `/stockfish/<filename>` in development and emits them into `stockfish/` on build.
  - `frontend/src/chess/bot/stockfishEngine.ts` and `frontend/src/chess/review/analysisEngine.ts` communicate with Stockfish via Web Worker messages (UCI protocol).
- **Browser Storage (`localStorage`)**:
  - Used for client-side user preferences (board settings, coach settings, theme).
- **PGN Import/Export**:
  - Handled client-side in `frontend/src/chess/pgn.ts` using `chess.js`.

## Implemented Client-Side Contracts (Issue #21)
- **Private Rooms P2P Protocol (`frontend/src/chess/multiplayer/types.ts`, `peerTransport.ts`)**:
  - Transport: WebRTC DataChannel via `peerjs` (`open-chess-room-<CODE>` peer IDs), with invite URL `/?room=<CODE>`.
  - Messages (`RoomMessage` union):
    - `hello` (`{ type: "hello", role }`) — Guest handshake on DataChannel open.
    - `match-init` (`{ type: "match-init", hostColor, timeControl, fen, whiteMs, blackMs, turn }`) — Host initializes board, side, and clocks.
    - `move` (`{ type: "move", from, to, promotion?, whiteMs, blackMs }`) — Move execution + authoritative clock sync.
    - `resign` (`{ type: "resign", color }`), `timeout` (`{ type: "timeout", winner }`), `draw-offer` (`{ type: "draw-offer", from }`), `draw-response` (`{ type: "draw-response", accepted }`), `rematch-request`, `rematch-accept`, `leave`.
- **Local Match History (`frontend/src/chess/matchHistory.ts`)**:
  - Storage key: `open-chess:match-history` (JSON array of `SavedMatch`, capped at 100 entries).
  - Fields: `id`, `playedAt` (ISO 8601), `mode` (`"local" | "bot" | "online"`), `opponentLabel`, `playerColor`, `whiteName`, `blackName`, `result` (`"1-0" | "0-1" | "1/2-1/2"`), `resultReason`, `timeControl`, `movesCount`, `accuracy` (`{ white, black } | null`), `pgn`.

## Implemented Client-Side Contracts (Issue #22)
- **Curated Puzzle & Training Dataset (`frontend/src/chess/puzzles/puzzlesData.ts`)**:
  - Client-side static dataset of 27 categorized exercises (`mate-in-1`, `mate-in-2`, `mate-in-3`, `fork`, `pin`, `skewer`, `discovered-attack`, `endgame`, `opening-trap`) across `beginner`, `intermediate`, and `advanced` levels.
  - Licensed/attributed to the Lichess Open Chess Puzzle Database (CC0 1.0) and public-domain classical studies.
- **Local Puzzle Progress (`frontend/src/chess/puzzles/puzzleEngine.ts`)**:
  - Storage key: `open-chess:puzzle-progress` (JSON map `Record<puzzleId, { solvedAt, attempts, usedHint }>`).

## Planned Contracts (Not Yet Implemented)
- **Go + MongoDB Backend (Issue #23)**: REST API endpoints and schemas for player profiles, match persistence, and aggregated statistics (win rate, average accuracy) are not yet defined.
