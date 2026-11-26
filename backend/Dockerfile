FROM node:24-slim

# Stockfish for analysis; util-linux provides setpriv for dropping root.
RUN apt-get update && \
    apt-get install -y --no-install-recommends stockfish util-linux && \
    rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY . .

RUN npm run build && npm prune --omit=dev && mkdir -p /app/data && chown -R node:node /app/data

ENV NODE_ENV=production
ENV PORT=3001
ENV STOCKFISH_PATH=/usr/games/stockfish
ENV PATH="/usr/games:${PATH}"

EXPOSE 3001

# Starts as root only to fix ownership of the mounted SQLite volume (older
# volumes were created by root), then runs the server as the unprivileged node user.
CMD ["sh", "-c", "chown -R node:node /app/data && exec setpriv --reuid=node --regid=node --init-groups node dist/index.js"]
