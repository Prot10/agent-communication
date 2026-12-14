# syntax=docker/dockerfile:1
# Build from the repository root:
#   docker build -f packages/server/Dockerfile -t agentlane-server .
# Node runs the TypeScript sources directly, so there is no build step.

# Both bases are pinned by the digest of their multi-platform index, read on 14 Dec 2026
# with `docker buildx imagetools inspect`; both carry Node 26.15.0 on amd64 and arm64.
FROM node:26.15.0-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818 AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/protocol/package.json packages/protocol/
COPY packages/server/package.json packages/server/
COPY packages/client-core/package.json packages/client-core/
COPY packages/claude-mod/package.json packages/claude-mod/
RUN npm ci --omit=dev --workspace @agentlane/server

# No shell and no package manager; runs as uid 65532.
FROM gcr.io/distroless/nodejs26-debian13:nonroot@sha256:98f3e55809fbef854a14bbcfc7a83e70906ff818643b60ff1c997a1c9ff49ac9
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
