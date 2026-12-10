# Multi-stage, multi-arch (linux/amd64 + linux/arm64) production image for MCUHive
# Build:  docker build -t mcuhive:latest .
# Run:    docker compose up -d

FROM node:22-alpine AS web-builder
WORKDIR /src/web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

FROM rust:1.85-bookworm AS server-builder
WORKDIR /src
COPY firmware/ ./firmware/
COPY server/ ./server/
WORKDIR /src/server
RUN cargo build --release

FROM debian:bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=server-builder /src/server/target/release/mcuhive-server /app/mcuhive-server
COPY --from=web-builder /src/web/dist /app/web/dist

RUN mkdir -p /data
ENV MCUHIVE_ADDR=0.0.0.0:8080 \
    MCUHIVE_DB=/data/mcuhive.db \
    MCUHIVE_WEB_DIST=/app/web/dist \
    MCUHIVE_COMMUNITY_HUB_URL=https://mcuhive.net

VOLUME ["/data"]
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD curl -fsS http://127.0.0.1:8080/api/health || exit 1

ENTRYPOINT ["/app/mcuhive-server"]
