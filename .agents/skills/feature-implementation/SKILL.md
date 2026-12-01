---
name: feature-implementation
description: Workflow for implementing new features in open-chess consistently with project conventions.
---

# Feature Implementation

## Steps
1. **Load context**: Read `docs/architecture.md` (and `docs/contracts.md` if touching storage, workers, or APIs).
2. **Locate existing patterns**: Check `frontend/src/chess/` for domain logic/hooks and `frontend/src/components/` for UI components before creating new ones.
3. **Implement**:
   - Keep chess rules in `chess.js` and heavy engine work in Web Workers (`stockfish`).
   - Keep UI copy in Brazilian Portuguese and verify theme compatibility (`Clássico`, `Escuro`, `Vidro`).
   - Add co-located `*.test.ts` / `*.test.tsx` tests using Vitest + `@testing-library/react`.
4. **Verify** (from `frontend/`):
   - `npm run lint`
   - `npm test`
   - `npm run build`
5. **Update docs** if you added new modules, routes, or contracts.
