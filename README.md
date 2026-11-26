# ♟️ Chess Training Application

A full-stack chess training application featuring SRS-based (Spaced Repetition System) puzzle learning, interactive boards, and real-time stockfish-powered analysis.

---

## 🏗️ Project Structure

This project is a monorepo consisting of:
-   **`/frontend`**: React 19 + Vite + TypeScript (plain CSS), served by Nginx in production.
-   **`/backend`**: TypeScript Node.js/Express server providing Google sign-in, SQLite-backed puzzle progress and game history, and Stockfish analysis.

Requirements: Node.js 24 (what CI and the Docker images use) and a local `stockfish` binary on `PATH` (or set `STOCKFISH_PATH`).

---

## 🚀 Local Development

You can now run shortcuts from the root directory to manage both services simultaneously.

### 1. Install all dependencies
```bash
npm run install:all
```

Copy `.env.example` to `backend/.env` and `frontend/.env.example` to `frontend/.env`, then fill in the Google client id and a JWT secret.

### 2. Run both services in development mode
This will start the frontend on `localhost:5173` and the backend on `localhost:3001` using `concurrently`.
```bash
npm run dev
```

### 💡 Individual Service Commands
If you need to run only one part of the app:
- **Frontend Only**: `npm run dev:frontend`
- **Backend Only**: `npm run dev:backend`
- **Tests (Frontend)**: `npm run test:frontend` (watch mode; add `-- --run` for one pass)
- **Lint (Frontend)**: `npm run lint:frontend`
- **Backend lint / tests**: `cd backend && npm run lint && npm test` (tests use a temporary SQLite file, never `backend/data/chess.db`)

---

## 🌐 Deployment (Docker + Traefik)

This project is configured for automated deployment to a VPS via GitHub Actions and Docker.

- **Checklist**: See [DEPLOY-CHECKLIST.md](./DEPLOY-CHECKLIST.md) for quick setup.
- **Detailed Guide**: See [DEPLOY.md](./DEPLOY.md) for advanced configuration.

### Deployment Workflow:
1.  **CI**: Every push and PR to `main` triggers `.github/workflows/main.yml` to lint, test, and verify the build for frontend and backend.
2.  **CD**: On pushes to `main`, the same pipeline builds Docker images, pushes them to GHCR (`latest` + commit SHA), and deploys over SSH. The deploy waits for container healthchecks and fails if they don't pass.

Important deployment detail:
- The backend persists only the SQLite database in the Docker volume.
- Training JSON content is bundled into the backend image at build time, so endgame and Polgar content updates require a backend redeploy but do not require wiping the VPS volume.

---

## 📚 Training Content

- **Training system design**: See [TRAINING-CONTENT.md](./TRAINING-CONTENT.md) for how Polgar puzzles and Silman-style endgames are sourced, selected, repeated, extended, and saved.

---

## 📝 Roadmap
-   [x] **Google OAuth 2.0**: Log in to sync your progress across devices.
-   [x] **SQLite Persistence**: User-specific puzzle progress, SRS scheduling and saved bot games.
-   [ ] **Comprehensive Stats**: Track your learning progress with deep analytics.

[plan.md](./plan.md) is the original auth/database design doc, kept for history.
