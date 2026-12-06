# syntax=docker/dockerfile:1
# Build from the repository root:
#   docker build -f packages/server/Dockerfile -t agentcomm-server .
# Node runs the TypeScript sources directly, so there is no build step.

# Both bases are pinned by the digest of their multi-platform index, read on 6 Dec 2026.
FROM node:26.14.0-slim@sha256:0266f6c9d930c7e62881a56f737231ea23fc02b0e96703da0784a09032f71389 AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/protocol/package.json packages/protocol/
COPY packages/server/package.json packages/server/
COPY packages/client-core/package.json packages/client-core/
COPY packages/claude-mod/package.json packages/claude-mod/
RUN npm ci --omit=dev --workspace @agentcomm/server

# No shell and no package manager; runs as uid 65532.
FROM gcr.io/distroless/nodejs26-debian13:nonroot@sha256:856db4bb580bcae43603aeba041fb63ed778add6d65a48a09dcdf6005a271b2c
WORKDIR /app
ENV NODE_ENV=production
COPY --from=dependencies /app/node_modules node_modules
COPY packages/protocol packages/protocol
COPY packages/server/package.json packages/server/package.json
COPY packages/server/migrations packages/server/migrations
COPY packages/server/src packages/server/src
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s --retries=3 \
	CMD ["/nodejs/bin/node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT ?? 8080}/healthz`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["packages/server/src/main.ts"]
