# Game Review, Move Classifications & Coach Bot (#14, #15, #17) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans or superpowers:subagent-driven-development to implement this plan task-by-task with superpowers:test-driven-development. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver Chess.com-style post-game Move Review and live Coach Bot mode powered by a dedicated full-strength Stockfish MultiPV analysis engine, 10 move classification badges in Brazilian Portuguese, deterministic tactical/positional explanations, evaluation bar, best-move board arrows, and player accuracy scores.

**Architecture:** Approach A from the spec: a dedicated `AnalysisEngine` runs `stockfish-19-lite-single` in its own lazy Web Worker (`UCI_LimitStrength = false`, `MultiPV = 2`) with a 4-field-FEN position cache completely decoupled from `BotEngine`. Pure classification and explanation modules (`openingBook.ts`, `classification.ts`, `coachComments.ts`) transform `(fenBefore, move, fenAfter, evalBefore, evalAfter)` into deterministic Chess.com badges, win-probability accuracy, and concrete Portuguese coaching phrases consumed by `useGameReview` in both live Coach mode and post-game Review mode.

**Tech Stack:** React 19, TypeScript 7, Stockfish 19 WASM (`lite-single`), chess.js, Tailwind CSS v4, Vitest, Testing Library.

**Spec:** `docs/superpowers/specs/2026-11-28-sound-and-game-review-design.md`

## Global Constraints

- Dedicated `AnalysisEngine` never enables `UCI_LimitStrength` and never blocks `BotEngine` turns.
- All UCI scores (`score cp X`, `score mate Y`) are normalized to White's perspective (`cpWhite`, `mateWhite`) immediately upon parsing.
- Exact 10 Portuguese labels: `Brilhante` (`brilliant`), `Grande lance` (`great`), `Melhor` (`best`), `Excelente` (`excellent`), `Bom` (`good`), `Teórico` (`book`), `Imprecisão` (`inaccuracy`), `Erro` (`mistake`), `Chance perdida` (`miss`), `Capivara` (`blunder`).
- Normal matches (`coachMode === false`) expose `"Revisar partida"` only after `status.kind !== "playing"` and `history.length > 0`.
- Coach mode (`coachMode === true` when `config.mode === "bot"`) evaluates plies live, shows the evaluation bar, move badges, coach card, toggleable best-move arrow, and `"Tentar outro lance"` on `inaccuracy` / `mistake` / `miss` / `blunder`.
- `antislop` active (`during`): Design Read `ENERGY 2 / RHYTHM 2 / MOTION 1`, owner-approved R-37 overrides for semantic 10-badge colors (`R-29`) and star icon on `Melhor` (`R-04`), WCAG AA contrast verified across `classic`, `dark`, and `glass` (`R-25`, `R-34`), zero em dashes (`R-02`), minimum `44x44px` touch targets (`R-03`), responsive evaluation bar (vertical on `lg:`, horizontal above board below `lg:`), and sound playback when stepping forward in review.

## Review Focus

1. Black-to-move UCI score inversion: Stockfish emits `score cp +150` when Black is ahead on Black's turn; failing to invert when `turn === "b"` flips every Black evaluation into a false blunder/advantage.
2. Terminal position evaluation: checkmate (`bestmove (none)`) or stalemate/draw at the final ply must resolve immediately via `chess.js` without waiting on or failing inside Stockfish.
3. Undo / Retry in Coach mode while `AnalysisEngine` is mid-search: undoing a blunder via `"Tentar outro lance"` must prune stale ply reviews and never attach an aborted or outdated evaluation to the new move played afterward.
4. Edge-square badge & arrow geometry on flipped boards: badges on `a8`/`h8`/`a1`/`h1` and best-move SVG arrows must stay unclipped inside the board and mirror coordinates accurately when `flipped === true`.
5. Canceling or leaving Review mode (`"Cancelar revisão"`, `"Sair da revisão"`, `"Nova partida"`): must abort any running batch evaluation cleanly without unhandled rejections and restore normal play controls when starting a new match.

---

### Task 1: Dedicated MultiPV `AnalysisEngine` & UCI Info Parser

**Files:**
- Create: `frontend/src/chess/review/types.ts`
- Create: `frontend/src/chess/review/analysisEngine.ts`
- Test: `frontend/src/chess/review/analysisEngine.test.ts`

**Interfaces:**
- Consumes: `createWorkerTransport`, `UciMove`, `UciTransport` from `frontend/src/chess/bot/`.
- Produces:
  - `export interface PvLine { multipv: number; depth: number; cpWhite: number | null; mateWhite: number | null; pv: UciMove[]; }`
  - `export interface PositionEvaluation { fenKey: string; turn: "w" | "b"; terminal: "checkmate" | "draw" | null; bestMove: UciMove | null; cpWhite: number | null; mateWhite: number | null; lines: PvLine[]; }`
  - `export interface EvaluateRequest { fen: string; movetimeMs?: number; multiPv?: 1 | 2; signal?: AbortSignal; }`
  - `export interface AnalysisEngine { evaluatePosition(req: EvaluateRequest): Promise<PositionEvaluation>; clearCache(): void; dispose(): void; }`
  - `export function normalizeFenKey(fen: string): string`
  - `export function parseUciInfoLine(line: string, turn: "w" | "b"): PvLine | null`
  - `export function createAnalysisEngine(createTransport?: () => UciTransport): AnalysisEngine`

- [ ] **Step 1: Write failing tests in `frontend/src/chess/review/analysisEngine.test.ts`**
  Cover:
  - `parseUciInfoLine` for White and Black turns (`cp` and `mate` sign inversion for Black, promotion moves in `pv`, ignoring `upperbound`/`lowerbound`-only lines without score or currmove noise).
  - Terminal checkmate and stalemate FENs returning instant evaluations without spawning Worker transport.
  - Full UCI handshake (`UCI_LimitStrength value false`, `MultiPV value 2`), caching by 4-field `fenKey`, `AbortSignal` (`stop` + `draining_stop` recovery), and real Node Stockfish WASM integration check on a mate-in-1 + tactical fork position.

- [ ] **Step 2: Run test to verify RED**
  Run: `cd frontend && npx vitest run src/chess/review/analysisEngine.test.ts`
  Expected: FAIL (`analysisEngine` module missing).

- [ ] **Step 3: Implement `types.ts` and `analysisEngine.ts`**
  Build the queued UCI state machine with `MultiPV` tracking, White-perspective score normalization, terminal short-circuiting, and 4-field FEN cache.

- [ ] **Step 4: Run test to verify GREEN**
  Run: `cd frontend && npx vitest run src/chess/review/analysisEngine.test.ts`
  Expected: PASS.

---

### Task 2: Opening Book, 10-Tier Move Classifier, Accuracy Math & Deterministic Coach Phrases

**Files:**
- Create: `frontend/src/chess/review/openingBook.ts`
- Create: `frontend/src/chess/review/classification.ts`
- Create: `frontend/src/chess/review/coachComments.ts`
- Test: `frontend/src/chess/review/classification.test.ts`

**Interfaces:**
- Consumes: `PositionEvaluation`, `PvLine` from Task 1.
- Produces:
  - `export type MoveClassification = "brilliant" | "great" | "best" | "excellent" | "good" | "book" | "inaccuracy" | "mistake" | "miss" | "blunder";`
  - `export interface ClassificationMeta { id: MoveClassification; label: string; shortSymbol: string; }`
  - `export const CLASSIFICATION_META: Record<MoveClassification, ClassificationMeta>;`
  - `export interface ReviewedPly { ply: number; color: "w" | "b"; san: string; from: Square; to: Square; fenBefore: string; fenAfter: string; classification: MoveClassification; accuracy: number; winBeforeWhite: number; winAfterWhite: number; evalAfter: PositionEvaluation; bestMove: UciMove | null; bestMoveSan: string | null; openingName: string | null; comment: string; }`
  - `export interface MatchReviewSummary { whiteAccuracy: number | null; blackAccuracy: number | null; counts: { w: Record<MoveClassification, number>; b: Record<MoveClassification, number> }; openingName: string | null; }`
  - `export function lookupOpening(fenAfter: string, ply: number): string | null`
  - `export function evalToWinPercentWhite(ev: Pick<PositionEvaluation, "cpWhite" | "mateWhite">): number`
  - `export function classifyGameMove(params: { ply: number; fenBefore: string; fenAfter: string; move: Move; evalBefore: PositionEvaluation; evalAfter: PositionEvaluation; prevReviewedPly?: ReviewedPly | null }): ReviewedPly`
  - `export function summarizeReview(plies: ReviewedPly[]): MatchReviewSummary`

- [ ] **Step 1: Write failing tests in `frontend/src/chess/review/classification.test.ts`**
  Cover all 10 classifications with concrete chess positions and evaluations:
  - `book`: `1. e4 e5 2. Nf3 Nc6 3. Bb5` -> `"Ruy López"`, classification `"book"`, accuracy `100`.
  - `brilliant`: Greek gift / piece sacrifice (`Bxh7+` or `Nxe5` leaving a piece capturable while maintaining winning/strong eval) -> `"brilliant"`, comment mentions sacrifice.
  - `great`: Only move where `MultiPV 1` holds `+0.5` and `MultiPV 2` drops to `-3.0` -> `"great"`.
  - `best`, `excellent`, `good`, `inaccuracy`, `mistake` across progressive centipawn/win% losses.
  - `miss`: Opponent blunders a piece or mate-in-2 (`evalBefore` jumps high), player plays a quiet non-losing move missing the punish -> `"miss"`, comment cites missed mate or capture.
  - `blunder`: Hanging the queen on an undefended attacked square (`Qd5` where pawn/knight captures it) -> `"blunder"` (`Capivara`), comment `"Você deixou sua dama pendurada em d5."`; allowing mate-in-2 -> comment `"Cuidado: esse lance permite mate forçado em 2."`.
  - `summarizeReview`: per-side accuracy rounding and category counts; zero em dashes in all generated comments (`R-02`).

- [ ] **Step 2: Run test to verify RED**
  Run: `cd frontend && npx vitest run src/chess/review/classification.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement `openingBook.ts`, `classification.ts`, and `coachComments.ts`**
  Implement ECO/classic opening map (generated from `chess.js` move sequences at module init so FEN keys are 100% exact!), sacrifice detector, win-probability & CAPS accuracy curves, 10-tier classifier, and factual Portuguese phrase generator.

- [ ] **Step 4: Run test to verify GREEN**
  Run: `cd frontend && npx vitest run src/chess/review/classification.test.ts`
  Expected: PASS.

---

### Task 3: `useGameReview` Hook & `useChessGame` Coach Mode Support

**Files:**
- Modify: `frontend/src/chess/useChessGame.ts`
- Create: `frontend/src/chess/review/useGameReview.ts`
- Test: `frontend/src/chess/review/useGameReview.test.tsx`

**Interfaces:**
- Consumes: `AnalysisEngine` (Task 1), `classifyGameMove`, `summarizeReview`, `ReviewedPly`, `MatchReviewSummary` (Task 2).
- Produces:
  - Updated `MatchConfig` in `useChessGame.ts` adding `coachMode: boolean` (default `false`), plus `fens: string[]` (`length === history.length + 1`) exposed on `useChessGame` snapshot so every ply has exact `fenBefore` and `fenAfter` even after `undo`.
  - `UseChessGameOptions` gains optional `analysisEngineFactory?: () => AnalysisEngine` and `analysisMovetimeMs?: number`.
  - `useGameReview` managing:
    - Live Coach evaluation as `history` grows when `coachMode === true` (with automatic pruning when `undo` shrinks `history`).
    - Post-game batch review (`startReview()`, `cancelReview()`, `exitReview()`), `reviewStatus: "idle" | "analyzing" | "ready" | "error"`, `progress: { completed: number; total: number }`, `reviewPly: number`, `setReviewPly`, `jumpToNextKeyError()`, `showBestMoveArrow: boolean`, `setShowBestMoveArrow`, `pliesByIndex: (ReviewedPly | undefined)[]`, `summary: MatchReviewSummary`.

- [ ] **Step 1: Write failing hook tests in `frontend/src/chess/review/useGameReview.test.tsx`**
  Cover:
  - Batch post-game review progress (`0..N`), completion summary, ply navigation, `"Próximo erro"` cycling, and `cancelReview()` aborting mid-run cleanly.
  - Live Coach mode: evaluates moves automatically as they are played, prunes evaluations cleanly when `undo()` is called ("Tentar outro lance") including mid-flight abort, and reuses cached evaluations instantly when entering post-game review.

- [ ] **Step 2: Run test to verify RED**
  Run: `cd frontend && npx vitest run src/chess/review/useGameReview.test.tsx`
  Expected: FAIL.

- [ ] **Step 3: Update `useChessGame.ts` and implement `useGameReview.ts`**
  Track FEN timeline cleanly in `useChessGame` and implement live + batch orchestration in `useGameReview`.

- [ ] **Step 4: Run test to verify GREEN**
  Run: `cd frontend && npx vitest run src/chess/review/useGameReview.test.tsx src/chess/useChessGame.test.tsx`
  Expected: PASS.

---

### Task 4: Badges, Evaluation Bar, Board Overlays, Coach Card & Game Review UI

**Files:**
- Create: `frontend/src/components/ClassificationBadge.tsx`
- Create: `frontend/src/components/EvaluationBar.tsx`
- Create: `frontend/src/components/CoachCard.tsx`
- Create: `frontend/src/components/GameReviewPanel.tsx`
- Modify: `frontend/src/components/Board.tsx`
- Modify: `frontend/src/components/MatchSetupPanel.tsx`
- Modify: `frontend/src/pages/BoardPage.tsx`
- Modify: `frontend/src/index.css`
- Test: `frontend/src/pages/GameReviewAndCoach.test.tsx`

**Interfaces:**
- Consumes: `useGameReview`, `ReviewedPly`, `MatchReviewSummary`, `MoveClassification`, `useSound`.
- Produces:
  - Accessible `ClassificationBadge` (custom SVGs for all 10 tiers, WCAG AA contrast across `classic`, `dark`, and `glass`).
  - Responsive `EvaluationBar` (vertical beside board on `lg:`, horizontal above board below `lg:`, flips with `flipped`).
  - `Board` props extended with optional `badgeOverlay?: { square: Square; classification: MoveClassification } | null` and `bestMoveArrow?: { from: Square; to: Square } | null` rendered in a non-interactive SVG/badge layer with flipped-board coordinate support and edge-safe inset positioning.
  - `MatchSetupPanel` toggle `"Jogar contra o bot treinador"` when `config.mode === "bot"`.
  - `CoachCard` (live classification, short phrase, `"Ver melhor lance"` toggle, `"Tentar outro lance"` button on errors).
  - `GameReviewPanel` (Accuracy % for White & Black, 10-badge breakdown table, current move explanation card, stepper `|<`, `<`, `>`, `>|`, `"Próximo erro"`, `"Sair da revisão"`, interactive move list buttons with `aria-current="step"`, keyboard `ArrowLeft`/`ArrowRight`/`Home`/`End`, and sound effect playback when advancing plies).

- [ ] **Step 1: Write failing UI integration tests in `frontend/src/pages/GameReviewAndCoach.test.tsx`**
  Cover:
  - Normal match hides `"Revisar partida"` during play, reveals it on game end (resign/checkmate), runs analysis with progress, renders White/Black Accuracy % + 10-tier breakdown, displays destination badge and best-move SVG arrow on `Board`, navigates via buttons, move list clicks, `"Próximo erro"`, and keyboard arrows, and plays move sound on forward step.
  - Coach Bot mode: enabling `"Jogar contra o bot treinador"` in `MatchSetupPanel` shows live `EvaluationBar`, renders `CoachCard` with hung-piece / mistake phrase, toggles best-move arrow, and `"Tentar outro lance"` undoes the blunder and allows playing a new move.

- [ ] **Step 2: Run test to verify RED**
  Run: `cd frontend && npx vitest run src/pages/GameReviewAndCoach.test.tsx`
  Expected: FAIL.

- [ ] **Step 3: Implement UI components and wire `BoardPage.tsx`**
  Verify every badge color pairing with `contrast-check.py` (`>= 4.5:1` for text, `>= 3.0:1` for non-text marks) across `classic`, `dark`, and `glass`.

- [ ] **Step 4: Run full test suite, linter, contrast verification, and production build**
  Run: `cd frontend && npm test && npm run lint && npm run build`
  Expected: All tests PASS, 0 lint warnings/errors, clean Vite production build.

- [ ] **Step 5: Commit Stage 2 work**
  Commit cleanly on branch `feat/issue-17-game-review`.
