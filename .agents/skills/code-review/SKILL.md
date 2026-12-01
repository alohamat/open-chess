---
name: code-review
description: Checklist for reviewing code changes in open-chess.
---

# Code Review

## Checklist
- **Correctness & Chess Rules**: Are legal moves, FEN/PGN, and game-end states handled via `chess.js` without duplicating rule logic?
- **Performance**: Does any Stockfish evaluation run in a Web Worker rather than blocking the main thread?
- **UI & Localization**: Is user-facing text in Brazilian Portuguese? Does it work across all 3 themes (`Clássico`, `Escuro`, `Vidro`)?
- **Contracts & Docs**: If storage, worker messages, or API boundaries changed, is `docs/contracts.md` updated?
- **Tests & Build**: Do `npm run lint`, `npm test`, and `npm run build` pass in `frontend/`?
