# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

Monorepo with two independent npm packages (`frontend/`, `backend/`), each with its own `package-lock.json`. Root `package.json` only has shortcuts and husky.

```bash
npm run install:all          # install both packages
npm run dev                  # frontend :5173 + backend :3001 via concurrently
```

Frontend (`cd frontend`):
- `npm run lint` — ESLint
- `npm test` — Vitest in **watch mode**; use `npm test -- --run` for a single pass
- `npx vitest run src/__tests__/ChessGame.test.ts` — single file; add `-t "name"` for a single test
- `npm run build` — `tsc -b && vite build` (`tsconfig.json` is a solution file, so it must be `tsc -b`; plain `tsc` checks nothing)

Backend (`cd backend`):
- `npm run lint` — `tsc --noEmit` (no ESLint in backend)
- `npm test` — `vitest run` (tests in `backend/test/`). `vitest.config.mts` points `CHESS_DATA_DIR` at a temp dir and runs files serially, so tests never touch `backend/data/chess.db`. Tests are excluded from `tsc`.
- `npm run smoke` — build and require `dist/index.js`
- `npm run dev` — nodemon; rebuilds to `dist/` and restarts on each change

Node 24 (CI and Docker). Stockfish must be installed locally (`STOCKFISH_PATH`, defaults to `stockfish` on PATH) for eval/bestmove/analyze endpoints. Backend env vars are listed in `.env.example`; frontend needs `VITE_GOOGLE_CLIENT_ID`. In production the backend refuses to start without `JWT_SECRET`.

The husky pre-commit hook runs frontend lint and frontend tests (`--run`). CI (`.github/workflows/main.yml`) runs lint + tests for both packages, backend smoke, and frontend build; pushes to `main` then build Docker images to GHCR (tagged `latest` and the commit SHA) and deploy to the VPS via SSH with `docker compose up --wait`, which fails the job if the containers' healthchecks (`/api/health` for the backend) don't pass. See `DEPLOY.md`.

CI installs with `npm ci --legacy-peer-deps`, which skips peer-only packages: anything tests import (e.g. `@testing-library/dom`) must be a direct dependency. Reproduce CI with `rm -rf node_modules && npm ci --legacy-peer-deps`, and temporarily move the repo-root `node_modules` aside: Node resolves packages upward, so a stray package there (it once held `vite`) hides missing dependencies that CI, which never installs the root, will hit.

Stack: Express 5, Vitest 5, ESLint 10 (flat config). `better-sqlite3` is pinned to 12.x: 13.x ships no prebuilt binaries and compiles with node-gyp, which the slim backend image can't do (no Python or C++ toolchain). CI's test job and macOS can compile it, so only the Docker build would fail. TypeScript stays on 5.9 because `typescript-eslint` doesn't support TS ≥ 6.1 yet. jest-dom is loaded via `@testing-library/jest-dom/vitest` in `src/test/setup.ts`.

## Architecture

**Backend** (`backend/`, Express + TypeScript, compiled to `dist/` with CommonJS):
- `index.ts` holds almost everything: CORS, the Stockfish wrapper (spawns a fresh `stockfish` process per request over UCI, with a timeout, behind a concurrency cap), SRS scheduling (`calcSRS()`), and all routes.
- `security.ts` has `sanitizeFen` (chess.js validation, returns canonical FEN), per-IP rate limiters, the engine concurrency limiter and `trust proxy` parsing. **Any client value interpolated into a UCI command must go through `sanitizeFen` or `parseIntegerInRange`**: a newline would inject arbitrary engine commands.
- `auth.ts` `verifyRequestToken` is the single JWT check (HS256 pinned, cookie or Bearer), used by `getMe` and `middleware/requireAuth.ts`. Cookie is `SameSite=Lax`, which relies on the SPA and API sharing one origin. Routes live on one `api` router that is mounted at both `/api` and `/`, so `/api/eval` and `/eval` both work.
- Endpoint groups: `/auth/*` (Google ID token → JWT, cookie-based), `/eval`, `/bestmove`, `/analyze` (Stockfish, rate-limited, no auth), `/puzzle/polgar`, `/puzzle/endgame`, `/puzzle/stats`, `/progress/*`, `/games` (saved game history with moves/move times). Everything except auth and engine endpoints goes through `middleware/requireAuth.ts`.
- `db.ts` uses `better-sqlite3` with WAL; DB file is `data/chess.db` relative to **process cwd** (override with `CHESS_DATA_DIR`). Tables: `users` (profile refreshed from Google on each login), `puzzle_progress` (per-user SRS state), `games`. The schema is created at startup with `CREATE TABLE IF NOT EXISTS`, and new columns are added through `ensureGameColumn`; there are no migration files. `played_at` is stored as SQLite UTC text but **returned as ISO-8601 with `Z`** (`PLAYED_AT_ISO`). Use that for any new query that returns it.
- Engine output: `parseAnalyze` keeps lines at the requested depth, falling back to the deepest one reached. Checkmate/stalemate positions only report `info depth 0 score mate 0` / `score cp 0`; `mate: 0` means the side to move is mated, and the UI shows it as `#`.
- Training content is static JSON in `backend/data/` (`polgar_puzzles.json`, `endgames.json`), copied into `dist/data/` on build and baked into the Docker image. Only the SQLite DB lives in the Docker volume, so content changes need a backend redeploy but no volume wipe. Puzzle ids must stay stable (`polgar-<problemid>`, `endgame-...`) because progress is keyed on them; `/progress/:puzzleId` rejects ids not present in the bundled JSON. See `TRAINING-CONTENT.md` for selection/SRS details and how to extend content.

**Frontend** (`frontend/`, React 19 + Vite + Vitest/jsdom):
- `App.tsx` is the main orchestrator for game modes: `pvp`, `bot`, `polgar`, `endgame` (`GameMode` type exported from `components/GameMenu.tsx`).
- `engine/ChessGame.ts` wraps `chess.js` and is the only place rules are evaluated; components work with its `Board`/`Square` types from `engine/types.ts`.
- In `polgar` mode every player move (click, drag-drop and promotion) must go through `usePuzzles().handlePuzzleMove`, not `commitMove`, or the solution check and progress reporting are skipped.
- `engine/eval.ts` is the backend API client (eval, bestmove, analyze, puzzles, progress). `API_BASE` is `http://localhost:3001` when hostname is `localhost`, otherwise `/api` (Traefik routes it in prod). The Vite dev proxy for `/api` exists too, but the client talks to :3001 directly in dev, so backend CORS must allow the dev origin.
- Hooks split App logic: `useChessGame` (game state), `useBot` (asks backend Stockfish for moves in `bot`/`endgame` modes, guarded against stale positions via `positionKey`/`sessionKey`), `usePuzzles` (Polgar/endgame flow + progress reporting), `usePersistence` (resumes in-progress game from `localStorage` key `chess_game_state`; stores PGN plus move times so resumed bot games keep their full history for saving).
- `context/AuthContext.tsx` handles Google login via `@react-oauth/google`; `pages/GameHistory.tsx` shows saved games with replay/analysis.

**Deploy**: `frontend/nginx.conf` serves the SPA with security headers (CSP is report-only for now). Each package has its own `.dockerignore` (Docker build contexts are `./frontend` and `./backend`, so the root one does not apply). The backend container chowns `/app/data`, then drops to the `node` user via `setpriv`.
