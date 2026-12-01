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

## Planned Contracts (Not Yet Implemented)
- **Go + MongoDB Backend (Issue #23)**: REST API endpoints and schemas for player profiles, match persistence, and aggregated statistics (win rate, average accuracy) are not yet defined.
- **Multiplayer Private Rooms (Issue #21)**: Real-time room synchronization protocol and local match history storage schema are not yet defined.

> When implementing Issue #21 or #23, document the exact request/response payloads, WebSocket events, and error formats here.
