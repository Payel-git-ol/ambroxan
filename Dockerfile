FROM node:26-bookworm-slim AS web
WORKDIR /web
COPY frontend/package*.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

FROM rust:1-bookworm AS api
WORKDIR /api
COPY backend/ ./
RUN cargo build --release --locked -j 1

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends libssl3 ca-certificates \
    && rm -rf /var/lib/apt/lists/*
COPY --from=api /api/target/release/ambroxan /usr/local/bin/
COPY --from=web /web/dist /srv/ambroxan
ENV STATIC_DIR=/srv/ambroxan LISTEN=0.0.0.0:8080
EXPOSE 8080
USER 65534:65534
ENTRYPOINT ["ambroxan"]
