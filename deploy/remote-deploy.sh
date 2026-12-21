#!/usr/bin/env bash
# Runs on the VPS, fed over SSH stdin by the deploy job.
# Expects OWNER_LC, GOOGLE_CLIENT_ID and JWT_SECRET to be exported
# before this script (the job prepends them to stdin, so secrets never
# appear in a process list or in the action's command line).
#
# Everything is inside main() so bash parses the whole script before running it:
# a command that reads stdin can't swallow the rest of the script.
set -euo pipefail

main() {
  cd ~/chess-app

  # Recreate .env from CI secrets; readable only by its owner.
  umask 077
  {
    printf 'GOOGLE_CLIENT_ID=%s\n' "$GOOGLE_CLIENT_ID"
    printf 'JWT_SECRET=%s\n' "$JWT_SECRET"
    printf 'DOMAIN=chess.phuman.me\n'
    printf 'GITHUB_USERNAME=%s\n' "$OWNER_LC"
  } > .env
  umask 022

  # Shared with the standalone Traefik in ~/proxy; no project owns it.
  docker network inspect proxy >/dev/null 2>&1 || docker network create proxy >/dev/null

  docker compose pull </dev/null
  # --wait fails the job if a container's healthcheck never passes.
  docker compose up -d --wait --wait-timeout 180 </dev/null
  docker image prune -f </dev/null
}

main
