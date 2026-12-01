# Architecture

This document describes the verified architecture of **open-chess**.

## Repository Layout
- `frontend/` — Vite + React 19 + TypeScript + Tailwind CSS v4 single-page application.
- `docs/` — Project documentation and design/implementation specs (`docs/superpowers/`).
- `AGENTS.md` — Entry-point instructions for AI agents.

## Frontend Structure (`frontend/src/`)
- **`App.tsx`**: Defines client-side routes via `react-router-dom` wrapped in `AppLayout`:
  - `/` → `BoardPage.tsx` (play local 2-player, vs-Bot, Coach Bot, online Private Rooms with clocks, and Game Review)
  - `/learn` → `LearnPage.tsx` (interactive tactical puzzles & training exercises + PGN Game Review)
  - `/settings` → `SettingsPage.tsx` (board, piece sets, sound, coach settings)
  - `/profile` → `ProfilePage.tsx` (local match statistics & Match History with PGN download and Game Review)
- **`chess/`**: Core chess domain logic and state hooks:
  - `useChessGame.ts` — Match state, move execution, clocks, online room orchestration, PGN/snapshot helpers (`pgn.ts`, `boardSnapshot.ts`).
  - `timeControl.ts` — Classic time control presets (Bullet, Blitz, Rapid, Untimed) and clock formatting.
  - `matchHistory.ts` — `localStorage` persistence for completed matches and review accuracy.
  - `multiplayer/` — `types.ts` (room message protocol & invite code helpers) and `peerTransport.ts` (WebRTC P2P DataChannel via `peerjs`).
  - `bot/` — `stockfishEngine.ts` & `types.ts` for Bot opponent move generation.
  - `review/` — `analysisEngine.ts` (Stockfish `MultiPV 2` evaluation), `classification.ts` (10 move categories), `coachComments.ts`, `openingBook.ts`, `useGameReview.ts`.
  - `puzzles/` — `types.ts`, `puzzlesData.ts` (curated CC0 1.0 / public-domain tactics, openings, and endgames), and `puzzleEngine.ts` (move validation, solution replay, filtering, `localStorage` progress).
  - `boardSettings.ts`, `pieceSets.ts`, `pieces.ts`, `CoachSettingsProvider.tsx` — Configuration and context providers.
- **`components/`**: Reusable UI components (`Board.tsx`, `ChessClock.tsx`, `EvaluationBar.tsx`, `GameReviewPanel.tsx`, `PuzzleTrainer.tsx`, `CoachCard.tsx`, `MatchSetupPanel.tsx`, `MatchHistoryList.tsx`, `MaterialBar.tsx`, `ClassificationBadge.tsx`, `PromotionDialog.tsx`, `PieceIcon.tsx`).
- **`layout/`**: `AppLayout.tsx` and `icons.tsx`.
- **`audio/` & `theme/`**: Sound effects and theme definitions.

## Stockfish WASM Integration
Configured in `frontend/vite.config.ts` via `stockfishAssetsPlugin()`:
- Resolves `lite-single` engine `.js` and `.wasm` files from the `stockfish` npm package.
- Serves them at `/stockfish/<filename>` during `vite` dev and emits them as bundle assets during `vite build`.
- Both `chess/bot/stockfishEngine.ts` and `chess/review/analysisEngine.ts` run Stockfish in Web Workers so engine evaluation never blocks the UI thread.

## Testing & Quality
- **Test Runner**: Vitest (`jsdom` environment) with `@testing-library/react` and `@testing-library/jest-dom`.
- **Linter**: `oxlint`.
- **Type Checking**: `tsc -b` as part of `npm run build`.
