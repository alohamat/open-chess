# Backend Go + MongoDB & Player Stats Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a Go + MongoDB REST backend with username/password JWT authentication, persistent match history, and aggregated player performance statistics, integrated with `ProfilePage`, `BoardPage`, and `LearnPage` with offline fallback.

**Architecture:** Normalized `users` and `matches` collections in MongoDB where every match mutation is idempotent by `(userId, clientMatchId)` and recalculates/persists `users.stats` over personal matches (`bot` + `online`). On the React frontend, an `AuthProvider` and typed API client synchronize `localStorage` match history with the Go backend on login, match end, review completion, and deletion while falling back cleanly when offline.

**Tech Stack:** Go 1.25 (`net/http` `ServeMux`), `go.mongodb.org/mongo-driver/v2`, `golang.org/x/crypto/bcrypt`, `github.com/golang-jwt/jwt/v5`, Docker Compose (MongoDB 7 + Go multi-stage build), React 19, TypeScript, Tailwind CSS v4, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-04-backend-player-stats-design.md`

## Global Constraints

- Go HTTP service lives in `backend/` and configures `PORT`, `MONGO_URI`, `MONGO_DB`, `JWT_SECRET`, and `CORS_ORIGINS` via environment variables.
- Personal performance stats (`wins`, `draws`, `losses`, `winRate`, `averageAccuracy`, `reviewedGames`) aggregate `bot` and `online` matches only; `totalGames` counts all saved matches including `local` 2-player games.
- UI copy must be in Brazilian Portuguese, zero em dashes anywhere (`antislop` R-02), minimum 44px touch targets (`min-h-11`), WCAG AA contrast across themes (`Clássico`, `Escuro`, `Vidro`), and keyboard-accessible controls.
- Components rendered standalone in existing unit tests without `<AuthProvider>` must continue working via safe context fallback.

## Review Focus

- Duplicate match sync on repeated login or retry (`POST /api/matches` or `POST /api/matches/sync` with same `id`): must upsert without duplicating matches or double-counting stats, and must not overwrite an existing non-null accuracy in MongoDB with `null`.
- Case-insensitive usernames (`"Matal"` vs `"matal"`): registration must reject case-insensitive duplicates with `409 Conflict` and login must find the account regardless of casing.
- Reviewing a saved match from `ProfilePage` -> `LearnPage`: finishing Stockfish review must persist the newly calculated accuracy back to both `localStorage` and `PATCH /api/matches/{id}/accuracy`, updating `averageAccuracy`.
- Offline / unreachable backend when logged in or guest: match completion, review, and `ProfilePage` viewing must never throw unhandled rejections or lose local matches, showing honest offline status instead.
- Empty/partial stats edge cases: 0 rated games must yield `winRate: 0` (never `NaN`) and 0 reviewed games must yield `averageAccuracy: null` (displayed as `--` in UI, never `0%` or `NaN%`).

---

### Task 1: Go Domain Validation, Auth (`bcrypt` + `JWT`), and Stats Calculator

**Files:**
- Create: `backend/go.mod`
- Create: `backend/internal/config/config.go`
- Create: `backend/internal/model/models.go`
- Create: `backend/internal/stats/calculator.go`
- Create: `backend/internal/stats/calculator_test.go`
- Create: `backend/internal/auth/auth.go`
- Create: `backend/internal/auth/auth_test.go`

**Interfaces:**
- Produces: `model.User`, `model.PlayerStats`, `model.Match`, `model.MatchInput`, `stats.ComputePlayerStats([]model.Match) model.PlayerStats`, `auth.HashPassword`, `auth.CheckPassword`, `auth.TokenManager`.

- [ ] **Step 1: Initialize Go module and write failing tests for stats calculator and auth**
- [ ] **Step 2: Run `go test ./...` to verify RED**
- [ ] **Step 3: Implement `model`, `config`, `stats`, and `auth` packages**
- [ ] **Step 4: Run `go test ./...` to verify GREEN**

### Task 2: Store Interface, MongoDB Repository, HTTP REST Handlers, and Docker Setup

**Files:**
- Create: `backend/internal/store/store.go`
- Create: `backend/internal/store/memory.go`
- Create: `backend/internal/store/mongo.go`
- Create: `backend/internal/store/mongo_integration_test.go`
- Create: `backend/internal/httpapi/server.go`
- Create: `backend/internal/httpapi/server_test.go`
- Create: `backend/cmd/server/main.go`
- Create: `backend/Dockerfile`
- Create: `backend/.env.example`
- Create: `backend/README.md`
- Create: `docker-compose.yml`

**Interfaces:**
- Consumes: `model`, `stats`, `auth`, `config`.
- Produces: REST API (`/api/health`, `/api/auth/register`, `/api/auth/login`, `/api/me`, `/api/matches`, `/api/matches/sync`, `/api/matches/{id}/accuracy`, `DELETE /api/matches/{id}`, `DELETE /api/matches`) and Docker Compose stack.

- [ ] **Step 1: Write failing HTTP API & store tests (`server_test.go` + `mongo_integration_test.go`) covering register, case-insensitive login, duplicate username 409, match creation, idempotent sync preserving accuracy, accuracy update, deletion, and CORS**
- [ ] **Step 2: Run `go test ./...` to verify RED**
- [ ] **Step 3: Implement `Store`, `MemoryStore`, `MongoStore`, `httpapi.NewHandler`, `cmd/server/main.go`, and Docker/env files**
- [ ] **Step 4: Run `go test ./...` (including live MongoDB container check) to verify GREEN**

### Task 3: Frontend Stats Calculation, API Client, and Auth Sync Context

**Files:**
- Modify: `frontend/src/chess/matchHistory.ts`
- Modify: `frontend/src/chess/matchHistory.test.ts`
- Create: `frontend/src/chess/api/types.ts`
- Create: `frontend/src/chess/api/client.ts`
- Create: `frontend/src/chess/api/authContext.ts`
- Create: `frontend/src/chess/api/AuthProvider.tsx`
- Create: `frontend/src/chess/api/authSync.test.tsx`
- Modify: `frontend/vite.config.ts`
- Create: `frontend/.env.example`

**Interfaces:**
- Produces: `computePlayerStats(matches)`, `ApiClient`, `useAuth()`, `AuthProvider`.

- [ ] **Step 1: Write failing Vitest tests in `matchHistory.test.ts` and `authSync.test.tsx`**
- [ ] **Step 2: Run `npm test` in `frontend/` to verify RED**
- [ ] **Step 3: Implement `computePlayerStats`, `client.ts`, `authContext.ts`, and `AuthProvider.tsx`**
- [ ] **Step 4: Run `npm test` in `frontend/` to verify GREEN**

### Task 4: Frontend UI Integration (`ProfilePage`, `BoardPage`, `LearnPage`, `AppLayout`)

**Files:**
- Modify: `frontend/src/main.tsx`
- Modify: `frontend/src/pages/ProfilePage.tsx`
- Modify: `frontend/src/pages/ProfilePage.test.tsx`
- Modify: `frontend/src/pages/BoardPage.tsx`
- Modify: `frontend/src/pages/LearnPage.tsx`
- Modify: `frontend/src/pages/LearnPage.test.tsx`

**Interfaces:**
- Consumes: `useAuth()`, `computePlayerStats()`.

- [ ] **Step 1: Write failing UI tests in `ProfilePage.test.tsx` and `LearnPage.test.tsx` for login/register, live backend stats display (`Taxa de vitória`, `Precisão média`), offline fallback, and saving accuracy when reviewing from Profile**
- [ ] **Step 2: Run `npm test` in `frontend/` to verify RED**
- [ ] **Step 3: Implement UI and sync hooks in `ProfilePage.tsx`, `BoardPage.tsx`, `LearnPage.tsx`, and wire `<AuthProvider>` in `main.tsx`**
- [ ] **Step 4: Run `npm run lint`, `npm test`, and `npm run build` in `frontend/` to verify GREEN**

### Task 5: Documentation Updates, Live Stack & Browser Verification, and GitHub PR

**Files:**
- Modify: `AGENTS.md`
- Modify: `docs/architecture.md`
- Modify: `docs/contracts.md`

- [ ] **Step 1: Update `AGENTS.md`, `docs/architecture.md`, and `docs/contracts.md` with accurate Go + MongoDB architecture, commands, schemas, and REST contracts**
- [ ] **Step 2: Start MongoDB + Go backend + Vite frontend, run MongoDB integration tests, verify UI across themes/viewports and keyboard/click-through (`antislop` Delivery Gate)**
- [ ] **Step 3: Commit cleanly, push `feat/issue-23-backend-player-stats`, and open PR via `gh pr create` with `Closes #23`**
