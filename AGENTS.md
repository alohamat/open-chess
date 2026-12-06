# AGENTS.md

Essential project context for AI coding agents working on **open-chess**. Keep this file concise; load detailed docs and skills on demand.

## Project Overview
- **open-chess** is a full-stack chess web application with:
  - `frontend/`: React 19 + TypeScript + Tailwind CSS v4 single-page app.
  - `backend/`: Go HTTP/REST API + MongoDB persistence for player accounts, match history, and aggregated performance statistics (Issue #23).

## Commands
- **Frontend** (run from `frontend/`):
  - `npm run dev` - Start Vite dev server (proxies `/api` to `http://localhost:8080`)
  - `npm run build` - Type-check (`tsc -b`) and build (`vite build`)
  - `npm run lint` - Run `oxlint`
  - `npm test` - Run `vitest run`
- **Backend & Database** (from repo root or `backend/`):
  - `docker compose up -d --build` - Start MongoDB 7 and containerized Go API (`:8080`)
  - `docker compose up -d mongodb` - Start MongoDB only for native Go development
  - `cd backend && go run ./cmd/server` - Start Go REST server locally
  - `cd backend && go test ./...` - Run Go unit and HTTP API tests (`TEST_MONGO_URI=mongodb://localhost:27017 go test ./...` includes live MongoDB integration tests)

## Core Conventions
- **TypeScript & React 19**: Functional components, modular hooks (`useChessGame` composing `useChessClock`, `useBotPlayer`, `usePrivateRoom`, and `matchPersistence`; `useGameReview` + `useReviewBoardController`; `useBoardInteraction`; `useAuth`), strict typing.
- **Go Backend**: Standard `net/http` routing, `mongo-driver/v2`, `bcrypt` + `JWT` authentication, environment-driven configuration, and idempotent match/stats persistence.
- **UI & Styling**: Tailwind CSS v4 (`@tailwindcss/vite`) with theme support (`Clássico`, `Escuro`, `Vidro`, etc.). UI copy is in Brazilian Portuguese.
- **Chess Logic**: `chess.js` handles rules, FEN/PGN, and legal moves.
- **Engine**: `stockfish` (`lite-single` WASM) runs asynchronously in Web Workers; never block the main UI thread.
- **Testing**: Co-located `*.test.ts` / `*.test.tsx` files in `frontend/` (Vitest + `@testing-library/react`) and `*_test.go` files in `backend/`.

## On-Demand Documentation & Skills
Read these only when relevant to the current task:
- `docs/architecture.md` - Directory structure, frontend/backend module responsibilities, and Stockfish worker setup.
- `docs/contracts.md` - REST API endpoints, MongoDB schemas, and client-side storage/worker/P2P boundaries.
- `backend/README.md` - Backend environment variables, Docker Compose usage, and test commands.
- `.agents/skills/feature-implementation/SKILL.md` - Workflow for implementing new features.
- `.agents/skills/code-review/SKILL.md` - Checklist for reviewing changes.
- `.agents/skills/github-issues/SKILL.md` - Conventions for creating/working with GitHub Issues via `gh`.
