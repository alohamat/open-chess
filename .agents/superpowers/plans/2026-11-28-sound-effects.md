# Sound Effects (#16) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans or superpowers:subagent-driven-development to implement this plan task-by-task with superpowers:test-driven-development. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add low-latency Chess.com-style synthesized sound effects for match start, moves, captures, castling, promotions, checks, illegal moves, and game end, with persistent toggle controls on Settings and Board pages.

**Architecture:** A pure Web Audio API synthesizer (`soundSynth.ts`) generates tactile wooden percussion and soft harmonic cues on demand without external audio assets, paired with a deterministic chess event resolver (`soundEvents.ts`). A global `SoundProvider` persists the `open-chess:sound` preference in `localStorage` with a safe default context fallback so standalone `<BoardPage />` tests continue working without wrapper boilerplate.

**Tech Stack:** React 19, TypeScript 7, Web Audio API, chess.js, Tailwind CSS v4, Vitest, Testing Library.

**Spec:** `docs/superpowers/specs/2026-11-28-sound-and-game-review-design.md`

## Global Constraints

- Zero external audio files or runtime network requests; synthesize all cues via Web Audio API.
- Graceful no-op when `AudioContext` is absent (`jsdom`), suspended, or throws.
- Event precedence per move: `game-end` > `move-check` > `promote` > `castle` > `capture` > `move-self` / `move-opponent`.
- Implicit match start (dragging White's first piece while `setupOpen` is true) plays only the move sound, not `game-start` + move simultaneously.
- `undo` and `openSetup` never trigger `game-end`, `capture`, or `move-check` sounds.
- Persist mute state under `localStorage` key `"open-chess:sound"` (`"on"` | `"off"`, default `"on"`).
- `antislop` active (`during`): zero em dashes in any UI copy or comments (`R-02`), minimum `44x44px` (`min-h-11`) touch targets (`R-03`), WCAG AA contrast across `classic`, `dark`, and `glass` themes (`R-25`, `R-34`), custom purposeful SVGs (`R-04`).

## Review Focus

1. Headless / restricted browser audio: `window.AudioContext` undefined or `resume()` rejecting must never throw an unhandled error or break gameplay.
2. Standalone `<BoardPage />` mounts in tests without `<SoundProvider>`: `useSound()` must work via fallback state without crashing existing tests.
3. Undo / New Game transitions from a finished game (`status.kind === "checkmate"` -> `openSetup` or `undo`): must not re-fire `game-end` sound when leaving a terminal state.
4. Bot vs Local perspective: in `bot` mode, player's move plays `move-self` and Stockfish's reply plays `move-opponent`; in `local` 2-player mode, White plays `move-self` and Black plays `move-opponent`.
5. Promotion dialog flow: selecting the target square opens `PromotionDialog` silently; only confirming the promotion piece fires `promote` (or `move-check` / `game-end` if the promoted piece checks or mates).

---

### Task 1: Sound Event Resolver & Web Audio Synthesizer

**Files:**
- Create: `frontend/src/audio/soundEvents.ts`
- Create: `frontend/src/audio/soundSynth.ts`
- Test: `frontend/src/audio/soundEvents.test.ts`

**Interfaces:**
- Produces:
  - `export type SoundCue = "game-start" | "move-self" | "move-opponent" | "capture" | "castle" | "promote" | "move-check" | "illegal" | "game-end";`
  - `export interface MoveSoundInput { move: { color: "w" | "b"; flags: string; captured?: string; promotion?: string }; inCheck: boolean; gameOver: boolean; mode: "local" | "bot"; playerColor: "w" | "b"; }`
  - `export function resolveMoveSound(input: MoveSoundInput): SoundCue`
  - `export interface SoundSynthesizer { play(cue: SoundCue): void; dispose(): void; }`
  - `export function createSoundSynthesizer(audioContextFactory?: () => AudioContext | null): SoundSynthesizer`

- [ ] **Step 1: Write failing unit tests in `frontend/src/audio/soundEvents.test.ts`**
  Cover:
  - Strict priority (`game-end` beats `move-check`, `move-check` beats `promote`, `promote` beats `capture`, `castle` (`k`/`q` flags) beats `move-self`, en passant flag `e` resolves to `capture`).
  - `move-self` vs `move-opponent` in both `bot` mode (player as Black) and `local` mode.
  - `createSoundSynthesizer`: no-op when factory returns `null` or throws, resumes `"suspended"` context, and schedules Web Audio nodes for each of the 9 `SoundCue` values without throwing.

- [ ] **Step 2: Run test to verify RED**
  Run: `cd frontend && npx vitest run src/audio/soundEvents.test.ts`
  Expected: FAIL (modules `soundEvents` and `soundSynth` do not exist).

- [ ] **Step 3: Implement `soundEvents.ts` and `soundSynth.ts`**
  Implement `resolveMoveSound` and `createSoundSynthesizer` using short filtered noise bursts (`BiquadFilterNode`) + decaying `OscillatorNode` envelopes (`triangle`/`sine`) for wooden chess timbres.

- [ ] **Step 4: Run test to verify GREEN**
  Run: `cd frontend && npx vitest run src/audio/soundEvents.test.ts`
  Expected: PASS.

---

### Task 2: Global `SoundProvider`, Settings Toggle & Board Quick Mute + Game Wiring

**Files:**
- Create: `frontend/src/audio/SoundProvider.tsx`
- Modify: `frontend/src/main.tsx`
- Modify: `frontend/src/layout/icons.tsx`
- Modify: `frontend/src/pages/SettingsPage.tsx`
- Modify: `frontend/src/components/Board.tsx`
- Modify: `frontend/src/pages/BoardPage.tsx`
- Create: `frontend/src/audio/SoundIntegration.test.tsx`

**Interfaces:**
- Consumes: `SoundCue`, `resolveMoveSound`, `createSoundSynthesizer` from Task 1.
- Produces:
  - `export const SOUND_STORAGE_KEY = "open-chess:sound";`
  - `export interface SoundContextValue { soundEnabled: boolean; setSoundEnabled: (enabled: boolean) => void; toggleSound: () => void; playSound: (cue: SoundCue) => void; }`
  - `export function SoundProvider({ children, synth }: { children: ReactNode; synth?: SoundSynthesizer }): JSX.Element`
  - `export function useSound(): SoundContextValue` (works both inside `SoundProvider` and standalone via fallback state so existing `<BoardPage />` tests never require wrapping).
  - `SoundOnIcon` and `SoundOffIcon` in `frontend/src/layout/icons.tsx`.

- [ ] **Step 1: Write failing integration tests in `frontend/src/audio/SoundIntegration.test.tsx`**
  Cover:
  - `SettingsPage` renders section `"Som"`, persists `"off"` / `"on"` in `localStorage["open-chess:sound"]`, and plays confirmation `"move-self"` cue when toggled back on.
  - `BoardPage` plays `"game-start"` on explicit `"Iniciar partida"`, `"move-self"` on quiet player move (without duplicate `"game-start"` on implicit first move), `"move-opponent"` on Stockfish move, `"capture"` on capture, `"illegal"` when clicking an invalid target square while a piece is selected, `"game-end"` on resignation/checkmate, and zero cues on `"Desfazer"` or `"Nova partida"`.
  - Quick mute button in `BoardPage` header toggles `soundEnabled` and suppresses subsequent cues when muted.

- [ ] **Step 2: Run test to verify RED**
  Run: `cd frontend && npx vitest run src/audio/SoundIntegration.test.tsx`
  Expected: FAIL (`SoundProvider` not found).

- [ ] **Step 3: Implement `SoundProvider.tsx`, icons, `SettingsPage` section, `Board` illegal callback, and `BoardPage` sound hooks**
  - Mount `<SoundProvider>` inside `<ThemeProvider>` in `main.tsx`.
  - Add optional `onIllegalMove?: () => void` prop to `Board.tsx` invoked whenever `setRejected(...)` fires.
  - Track match transitions cleanly in `BoardPage.tsx` (explicit `startMatch` vs move history growth vs resignation, ignoring history shrinkage from `undo` or `openSetup`).

- [ ] **Step 4: Run full test suite, linter, and production build**
  Run: `cd frontend && npm test && npm run lint && npm run build`
  Expected: All tests PASS, 0 lint warnings/errors, clean Vite production build.

- [ ] **Step 5: Commit Stage 1 work**
  Commit cleanly on branch `feat/issue-16-sound-effects`.
