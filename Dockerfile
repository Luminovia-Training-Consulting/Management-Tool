FROM oven/bun:1-slim AS builder

WORKDIR /app

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

COPY . .
RUN bun --bun nuxt build

FROM oven/bun:1-slim AS runner

WORKDIR /app

ENV NODE_ENV=production \
    DATABASE_PATH=/data/luminovia.db \
    FILES_DIR=/data/files \
    TZ=Europe/Berlin \
    PORT=3000 \
    HOST=0.0.0.0

RUN mkdir -p /data/files

COPY --from=builder /app/.output ./.output
COPY --from=builder /app/drizzle ./drizzle

EXPOSE 3000

CMD ["bun", ".output/server/index.mjs"]
