FROM node:24-bookworm-slim AS base
WORKDIR /app
RUN apt-get update \
    && apt-get install -y --no-install-recommends openssl \
    && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./

FROM base AS build
RUN npm ci
COPY . .
RUN npx prisma generate && npm run build

FROM base AS deps
RUN npm ci --omit=dev

FROM base
ENV NODE_ENV=production \
    DATABASE_URL=file:/app/data/cbt.db
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=build /app/dist ./dist
COPY server.mjs prisma.config.ts ./
COPY prisma ./prisma
# Satu-satunya file src/ yang dipakai di luar build: migrasi, seed, dan skrip pemeliharaan.
COPY src/lib/server/db/sqlite-adapter.mjs src/lib/server/db/seed-shared.mjs ./src/lib/server/db/
COPY scripts/domain-json.mjs scripts/preflight-domain-migration.mjs scripts/remediate-legacy-module-courses.mjs scripts/report-legacy-sessions.mjs ./scripts/
# Volume baru mewarisi pemilik folder ini. Volume lama: lihat `izin-data` di compose.yaml.
RUN mkdir data && chown node:node data
USER node

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 CMD node -e "fetch('http://127.0.0.1:8080/api/health').then((response) => { if (!response.ok) process.exit(1); }).catch(() => process.exit(1))"

CMD ["sh", "-c", "npx prisma migrate deploy && if [ \"${SEED_DEMO:-false}\" = true ] && [ ! -f /app/data/.demo-seeded ]; then npm run prisma:seed && touch /app/data/.demo-seeded; fi && exec node server.mjs"]
