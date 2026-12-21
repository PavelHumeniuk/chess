# Advanced Deployment Guide (Traefik + Docker Compose)

This project is now structured as a monorepo with separate `frontend` and `backend` services, routed by a shared Traefik that also handles SSL.

## Architecture

- **Frontend**: React served by Nginx (Port 80 internally).
- **Backend**: Node.js + Stockfish (Port 3001 internally).
- **Reverse Proxy**: a standalone Traefik in `~/proxy` on the VPS (ports 80/443), shared by all phuman.me sites. It is not part of this project: stopping chess does not affect the other sites. The two are joined by the external Docker network `proxy`. Its files are in the `DeepMine` repository, `infra/proxy/`.
- **Persistent volume**: SQLite database only.
- **Bundled content**: `polgar_puzzles.json` and `endgames.json` are copied into the backend image during build and loaded from `dist/data` at runtime.

---

## 1. DNS Setup (GoDaddy)
Add an `A` record for your subdomain (e.g., `chess`):
- **Type**: `A`
- **Name**: `chess`
- **Value**: Your Virtual Private Server (VPS) IP.
- **TTL**: `600` (or default).

## 2. VPS Preparation

### 1. SSH into your VPS
To connect to your server, run:
```bash
ssh root@YOUR_VPS_IP
```

### 2. Add your SSH Key to the VPS
If you already created an SSH key on your Mac, you must add it to the server so GitHub Actions can deploy:
```bash
# Run this on your MAC (replaces YOUR_VPS_IP with the real IP)
ssh-copy-id root@YOUR_VPS_IP
```

### 3. Install Docker
Once logged into your VPS, run:
```bash
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER
```

Create the application directory:
```bash
mkdir -p ~/chess-app
cd ~/chess-app
```

## 3. Configuration
Create a `.env` file on your VPS:
```env
GITHUB_USERNAME=your-github-username
DOMAIN=chess.yourdomain.com
GOOGLE_CLIENT_ID=your-google-oauth-client-id
JWT_SECRET=your-long-random-secret
```

## 4. CI/CD Setup (GitHub Actions)
Add the following Secrets to the `VPS_HOST` **environment** of the repository (**Settings > Environments > VPS_HOST**), where the deploy jobs read them:

| Secret | Description |
| :--- | :--- |
| `VPS_HOST` | Your VPS IP Address. |
| `VPS_USER` | SSH Username (e.g., `root`). |
| `VPS_SSH_KEY` | Private key of the dedicated deploy key (below), not your personal key. |
| `VITE_GOOGLE_CLIENT_ID` | Google OAuth client id; baked into the frontend image and written to the VPS `.env` as `GOOGLE_CLIENT_ID`. |
| `JWT_SECRET` | Session signing secret (`openssl rand -hex 32`). The backend refuses to start in production without it. |

Note: every deploy rewrites `~/chess-app/.env` on the VPS from these secrets, so change values here, not on the server.

### Deploy key
Use a key that exists only for this CI job:
```bash
ssh-keygen -t ed25519 -N "" -C "chess-deploy (GitHub Actions)" -f ~/.ssh/chess_deploy
ssh-copy-id -i ~/.ssh/chess_deploy.pub root@YOUR_VPS_IP
gh secret set VPS_SSH_KEY -R PavelHumeniuk/chess --env VPS_HOST < ~/.ssh/chess_deploy
```
To revoke it, delete the `chess-deploy` line from `/root/.ssh/authorized_keys` on the server.

### How the deploy job reaches the server
- Plain `ssh`/`scp` on the runner, no third-party SSH actions, so the private key never
  reaches code we don't control. All actions are pinned to commit SHAs.
- The server is verified against [`deploy/known_hosts`](deploy/known_hosts)
  (`StrictHostKeyChecking yes`). If the server is rebuilt and its host keys change,
  the deploy fails until that file is updated (check fingerprints against the server console):
  ```bash
  ssh-keyscan -t ed25519,ecdsa,rsa YOUR_VPS_IP | grep -v '^#' | sort > deploy/known_hosts
  ```
- [`deploy/remote-deploy.sh`](deploy/remote-deploy.sh) runs on the server; secrets reach it
  over SSH stdin and the `.env` it writes is readable only by its owner.

## 5. First Deployment
1. Copy the root `docker-compose.yml` to `~/chess-app/docker-compose.yml` on your VPS.
2. Push your code to the `main` branch.
3. GitHub Actions will:
   - Build and push Docker images to **GitHub Container Registry (GHCR)**.
   - SSH into your VPS and pull the latest images.
   - Run `docker compose up -d`.
   - The Traefik in `~/proxy` (must be running) will automatically provision an SSL certificate via Let's Encrypt.

### Content Update Note

When you change endgame or Polgar JSON content:

- redeploy the backend image so the new bundled `dist/data/*.json` files are published
- do not wipe the `chess_db` volume just to refresh training content

The Docker volume mounted at `/app/data` is for `chess.db` persistence. Training content should come from the image, not from that mutable volume.

### Runtime and security notes

- Deploys run `docker compose up -d --wait`: the job fails if the backend (`GET /api/health`) or frontend healthcheck doesn't pass within 3 minutes, so check the Actions log, then `docker compose ps` / `docker compose logs backend` on the VPS.
- Images are tagged `latest` and with the commit SHA. To roll back, set the backend/frontend `image:` in `~/chess-app/docker-compose.yml` to `…:<previous-sha>` and run `docker compose up -d --wait`. The next deploy overwrites that file.
- Images use Node.js 24. The backend container starts as root only to `chown` the `/app/data` volume (older volumes were root-owned), then runs the server as the unprivileged `node` user.
- The backend trusts one proxy hop (Traefik) for client IPs, which the per-IP rate limits rely on. Override with `TRUST_PROXY` if the proxy chain changes.
- Stockfish runs at most `STOCKFISH_MAX_CONCURRENT` processes at once (default 4); extra requests queue briefly, then get `503`.
- The auth cookie is `HttpOnly`, `Secure`, `SameSite=Lax`. That works because the SPA and `/api` share one origin. Serving the API from a different site would need a different setup.
- The frontend Nginx config (`frontend/nginx.conf`) sets security headers and a **report-only** Content-Security-Policy. After checking that Google Sign-In shows no CSP violations in the browser console, rename the header to `Content-Security-Policy` to enforce it.

---

## Local Development
Since the project is now split, you can run them separately:

**Backend**:
```bash
cd backend
npm install
npm run dev
```

**Frontend**:
```bash
cd frontend
npm install
npm run dev
```
On `localhost` the frontend calls `http://localhost:3001` directly (see `API_BASE` in `frontend/src/engine/eval.ts`); on other hosts it uses `/api`, which the Vite dev proxy forwards to the backend.
