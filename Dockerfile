# syntax=docker/dockerfile:1

# ---------- builder: install all deps, typecheck and build ----------
FROM node:24-slim AS builder
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run typecheck && npm run build

# ---------- runner: production deps + built output only ----------
FROM node:24-slim AS runner
WORKDIR /app

# ffmpeg: video posters + HEIC/HEIF fallback decoding; libheif-examples: HEIF tooling (heif-convert)
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg libheif-examples ca-certificates \
  && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/dist-server ./dist-server

# Entrypoint fixes ownership of the mounted /data volume (Railway/Docker mount it as root),
# then drops privileges to the node user via runuser.
COPY scripts/docker-entrypoint.sh ./scripts/docker-entrypoint.sh
RUN chmod +x /app/scripts/docker-entrypoint.sh && mkdir -p /data && chown node:node /data

ENV NODE_ENV=production \
    PORT=3001 \
    DATA_DIR=/data \
    COOKIE_SECURE=true

EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3001) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

ENTRYPOINT ["/app/scripts/docker-entrypoint.sh"]
CMD ["node", "--disable-warning=ExperimentalWarning", "dist-server/index.js"]
