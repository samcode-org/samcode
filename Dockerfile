# SamCode Docker image ([S14] §5, [S06] §4, Task 9.13 / S12.5)
# Multi-arch image for linux/amd64 and linux/arm64 using Alpine + musl binary.
# Usage:
#   docker run -it --rm -v "$PWD:/work" -e ANTHROPIC_API_KEY ghcr.io/samcode-org/samcode

FROM oven/bun:1-alpine AS builder
ARG SAMCODE_VERSION=0.1.0
WORKDIR /src

COPY package.json bun.lock bunfig.toml tsconfig.base.json ./
COPY packages/core/package.json packages/core/
COPY packages/tui/package.json packages/tui/
COPY packages/cli/package.json packages/cli/
COPY packages/sdk/package.json packages/sdk/
COPY packages/plugin/package.json packages/plugin/
COPY packages/models/package.json packages/models/
COPY apps/docs/package.json apps/docs/
COPY apps/web/package.json apps/web/
COPY integrations/github-action/package.json integrations/github-action/

RUN bun install --frozen-lockfile --ignore-scripts

COPY packages/ packages/
COPY scripts/ scripts/
COPY LICENSE ./

ARG TARGETARCH
RUN set -eu; \
    case "${TARGETARCH:-amd64}" in \
      amd64) SAMCODE_TARGET="linux-x64-musl" ;; \
      arm64) SAMCODE_TARGET="linux-arm64-musl" ;; \
      *) echo "Unsupported TARGETARCH: ${TARGETARCH}" >&2; exit 1 ;; \
    esac; \
    bun scripts/build-binaries.ts --targets "${SAMCODE_TARGET}" --no-npm --version "${SAMCODE_VERSION}"; \
    cp "dist/bin/samcode-${SAMCODE_TARGET}" /tmp/samcode; \
    chmod 0755 /tmp/samcode

FROM alpine:3.21
RUN apk add --no-cache bash ca-certificates git libgcc libstdc++ ripgrep \
    && addgroup -S samcode \
    && adduser -S -G samcode -h /home/samcode samcode \
    && mkdir -p /work \
    && chown samcode:samcode /work

COPY --from=builder /tmp/samcode /usr/local/bin/samcode

ENV HOME=/home/samcode \
    TERM=xterm-256color

USER samcode
WORKDIR /work

ENTRYPOINT ["samcode"]
