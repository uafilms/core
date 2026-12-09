FROM oven/bun:1.4-slim AS deps

WORKDIR /app

COPY package.json bun.lock ./
COPY web/package.json ./web/

# Native packages ship prebuilt binaries (better-sqlite3). isolated-vm is not
# installed: webcrack uses it only for its VM decoder, and the Bun path supplies
# a node:vm sandbox in src/providers/uaserials/decrypt.ts instead. Skipping
# install scripts keeps the image free of Python/make/g++ and avoids building a
# Node-API binary that Bun cannot load.
RUN bun install --frozen-lockfile --no-progress --ignore-scripts

FROM deps AS builder

COPY tsconfig.json ./
COPY scripts/ ./scripts/
COPY src/ ./src/
COPY web/ ./web/

RUN bun node_modules/typescript/bin/tsc \
    && bun scripts/build-lampa.ts \
    && bun run --cwd web build

FROM oven/bun:1.4-slim AS prod-deps

WORKDIR /app

COPY package.json bun.lock ./
COPY web/package.json ./web/

RUN bun install --frozen-lockfile --production --no-progress --ignore-scripts

FROM oven/bun:1.4-slim AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000

COPY --from=prod-deps /app/node_modules ./node_modules
COPY package.json bun.lock ./
COPY web/package.json ./web/
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/web/dist ./web/dist
COPY scripts/bun-start.mjs ./scripts/bun-start.mjs
COPY public/ ./public/

RUN mkdir -p cache && chmod 777 cache

EXPOSE 3000

CMD ["bun", "scripts/bun-start.mjs"]
