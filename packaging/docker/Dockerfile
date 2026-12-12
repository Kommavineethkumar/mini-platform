# syntax=docker/dockerfile:1
#
# The Mini Portal server (`mini portal`) as a container: headless binary (no window, no WebKit), SQLite on a volume.
#
#   docker build -f packaging/docker/Dockerfile -t mini-portal .            (from the repository root; builds everything)
#   docker run -d --name mini-portal -p 7420:7420 -v mini-portal:/data \
#     -e MINI_PORTAL_PUBLIC_URL=https://portal.example.com mini-portal
#
# Faster, with a binary you already built (scripts/build.sh --headless  ->  target/release/mini, Linux x86-64 glibc):
#
#   mkdir -p .docker-bin && cp target/release/mini .docker-bin/mini
#   docker build -f packaging/docker/Dockerfile --target runtime --build-arg BIN_SOURCE=prebuilt -t mini-portal .
#
# The Portal speaks plain HTTP: put a TLS reverse proxy (Caddy, nginx, Traefik) in front of it for anything but a
# trial, and give it its public address with MINI_PORTAL_PUBLIC_URL so invite links are right.
# See docs/DISTRIBUTION.md, "Run your own Portal".
#
# The same file also builds the Mini host (`mini serve`), the whole Mini without a window, for the "Run Mini on a
# server" recipe. The default target stays the Portal; ask for the host by name:
#
#   docker build -f packaging/docker/Dockerfile --target host -t mini-host .
#
# See compose.example.yml for the Portal, the host and a TLS front end together, and docs/DISTRIBUTION.md, "Run Mini
# on a server".

ARG BIN_SOURCE=build
# The base of the runtime image. The binary needs a glibc at least as new as the one it was built with, so a binary
# built on a newer distribution than Debian 12 needs a matching base (for example ubuntu:24.04).
ARG RUNTIME_BASE=debian:bookworm-slim

# ---- 1. JavaScript: the UI kit, SDK, shell and apps are embedded in the binary.
FROM node:22-bookworm-slim AS ui
RUN corepack enable
WORKDIR /src
COPY . .
RUN pnpm install --frozen-lockfile && pnpm build

# ---- 2. Rust: the headless binary.
FROM rust:1-bookworm AS build
WORKDIR /src
COPY --from=ui /src /src
RUN cargo build --release --locked --no-default-features -p mini \
 && mkdir -p /out && cp target/release/mini /out/mini

# ---- (alternative source of the binary) a file in .docker-bin/ on the build host.
FROM scratch AS prebuilt
COPY .docker-bin/mini /out/mini

FROM ${BIN_SOURCE} AS bin

# ---- 3. What the Portal and the host images share: the binary, an unprivileged user and a data volume.
FROM ${RUNTIME_BASE} AS common
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates git openssh-client tini \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --system --uid 10001 --home-dir /data --shell /usr/sbin/nologin mini \
 && mkdir -p /data && chown mini:mini /data
COPY --from=bin /out/mini /usr/local/bin/mini
# Third-party licence notices (tools/third-party-notices.mjs; CI checks that the file is current).
COPY THIRD_PARTY_NOTICES.md LICENSE NOTICE /usr/share/doc/mini/
USER mini
ENV MINI_HOME=/data
VOLUME ["/data"]

# ---- 4a. The Mini host (`docker build --target host`). The shell is embedded in the binary, so nothing else is
# copied. The host listens on 127.0.0.1 inside the container; Relay's gateway listens on 127.0.0.1:17411. Nothing is
# exposed: a TLS proxy in the same network namespace publishes the gateway (see compose.example.yml). Run
# `mini relay ...` in it with `docker compose exec host mini relay ...`. A passphrase-protected Mini needs
# MINI_PASSPHRASE_FILE to unlock without a person (see docs/DISTRIBUTION.md).
FROM common AS host
ENTRYPOINT ["/usr/bin/tini", "--", "mini", "serve"]
CMD []

# ---- 4b. The Portal. Last in the file, so it is what a plain `docker build` produces.
FROM common AS runtime
EXPOSE 7420
# A TCP-level GET /portal/v1/health; the slim image has no curl.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["bash", "-c", "exec 3<>/dev/tcp/127.0.0.1/7420 && printf 'GET /portal/v1/health HTTP/1.0\\r\\n\\r\\n' >&3 && head -n 1 <&3 | grep -q ' 200 '"]
ENTRYPOINT ["/usr/bin/tini", "--", "/bin/sh", "-c", "exec mini portal --data /data --listen 0.0.0.0:7420 ${MINI_PORTAL_PUBLIC_URL:+--public-url \"$MINI_PORTAL_PUBLIC_URL\"} \"$@\"", "mini-portal"]
CMD []
