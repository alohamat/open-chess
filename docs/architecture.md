# Architecture

This document describes the verified architecture of **open-chess**.

## Repository Layout
- `frontend/` — Vite + React 19 + TypeScript + Tailwind CSS v4 single-page application.
- `docs/` — Project documentation and design/implementation specs (`docs/superpowers/`).
- `AGENTS.md` — Entry-point instructions for AI agents.

## Frontend Structure (`frontend/src/`)
- **`App.tsx`**: Defines client-side routes via `react-router-dom` wrapped in `AppLayout`:
  - `/` → `BoardPage.tsx` (play local 2-player, vs-Bot, Coach Bot, and Game Review)
  - `/learn` → `LearnPage.tsx` (learning section)
  - `/settings` → `SettingsPage.tsx` (board, piece sets, sound, coach settings)
  - `/profile` → `ProfilePage.tsx` (currently a minimal placeholder)
- **`chess/`**: Core chess domain logic and state hooks:
  - `useChessGame.ts` — Match state, move execution, PGN/snapshot helpers (`pgn.ts`, `boardSnapshot.ts`).
  - `bot/` — `stockfishEngine.ts` & `types.ts` for Bot opponent move generation.
  - `review/` — `analysisEngine.ts` (Stockfish `MultiPV 2` evaluation), `classification.ts` (10 move categories), `coachComments.ts`, `openingBook.ts`, `useGameReview.ts`.
  - `boardSettings.ts`, `pieceSets.ts`, `pieces.ts`, `CoachSettingsProvider.tsx` — Configuration and context providers.
- **`components/`**: Reusable UI components (`Board.tsx`, `EvaluationBar.tsx`, `GameReviewPanel.tsx`, `CoachCard.tsx`, `MatchSetupPanel.tsx`, `MaterialBar.tsx`, `ClassificationBadge.tsx`, `PromotionDialog.tsx`, `PieceIcon.tsx`).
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
