# AGENTS.md

Essential project context for AI coding agents working on **open-chess**. Keep this file concise; load detailed docs and skills on demand.

## Project Overview
- **open-chess** is currently a client-side React + TypeScript chess web application located in `frontend/`.
- There is **no `backend/` directory yet** (planned in GitHub Issue #23).

## Commands (run from `frontend/`)
- `npm run dev` — Start Vite dev server
- `npm run build` — Type-check (`tsc -b`) and build (`vite build`)
- `npm run lint` — Run `oxlint`
- `npm test` — Run `vitest run`

## Core Conventions
- **TypeScript & React 19**: Functional components, hooks (`useChessGame`, `useGameReview`), strict typing.
- **UI & Styling**: Tailwind CSS v4 (`@tailwindcss/vite`) with theme support (`Clássico`, `Escuro`, `Vidro`). UI copy is in Brazilian Portuguese.
- **Chess Logic**: `chess.js` handles rules, FEN/PGN, and legal moves.
- **Engine**: `stockfish` (`lite-single` WASM) runs asynchronously in Web Workers; never block the main UI thread.
- **Testing**: Co-located `*.test.ts` / `*.test.tsx` files using Vitest and `@testing-library/react`.

## On-Demand Documentation & Skills
Read these only when relevant to the current task:
- `docs/architecture.md` — Directory structure, module responsibilities, and Stockfish asset/worker setup.
- `docs/contracts.md` — Current client-side persistence/worker boundaries and backend contract status.
- `.agents/skills/feature-implementation/SKILL.md` — Workflow for implementing new features.
- `.agents/skills/code-review/SKILL.md` — Checklist for reviewing changes.
- `.agents/skills/github-issues/SKILL.md` — Conventions for creating/working with GitHub Issues via `gh`.
