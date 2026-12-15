---
name: agentlane-server-release
description: Release the server of AgentLane - the checks before a version tag, the tag that publishes the container image to GHCR, the migration rules that keep an upgrade safe, and what to verify after. Use when asked to release, tag, publish or upgrade the server, or when changing the Dockerfile, compose.yaml or a migration.
---

# Releasing the server

A tag `v<major>.<minor>.<patch>` makes `.github/workflows/release.yml` build `packages/server/Dockerfile` for amd64 and arm64 and push `ghcr.io/prot10/agentlane-server` as `<version>`, `<major>.<minor>` and `latest`. Its first run, for v0.1.0 on 15 Dec 2026, took 80 s and passed with no warning or annotation.

Pushing and tagging publish. Do neither unless the owner asked for this release.

## Before the tag

1. `npm run check`, `npm test`, `npm run test:pg18`, `npm run test:mod`, `npm run test:container` pass locally, and CI is green on the commit.
2. Migrations: every change of the database since the last release is a new file in `packages/server/migrations/`; no file that a release contained was edited. A migration must work on a database with data: adding a `not null` column needs a default, and a new check must hold for old rows.
3. The protocol: a deployed mod may be older than the server. A request field the server now requires breaks every installed mod; add fields as optional, with a default.
4. `version` in `packages/server/package.json` equals the tag. The mod's version (`plugin/.claude-plugin/plugin.json`) moves only when the mod changed.
5. `docs/deployment.md` says what an upgrade needs, if anything beyond pulling the image.

## The tag

```bash
git tag -a v0.1.0 -m "Server 0.1.0"
git push origin v0.1.0
```

## After

- The package page shows the three tags for both platforms: `docker buildx imagetools inspect ghcr.io/prot10/agentlane-server:<version>` lists `linux/amd64` and `linux/arm64` (and `unknown/unknown` entries: the build's attestations, which build-push-action adds by default).
- The image is public: the repository is open source. The first push (v0.1.0) started public, so the Actions page was right that the package "inherits the visibility ... of the repository" and the container registry page's "the default visibility is private" did not apply. `gh api /users/Prot10/packages/container/agentlane-server --jq .visibility` needs the `read:packages` scope, which the usual `gh` login lacks (HTTP 403). Without it, pull anonymously: a public image answers 200 to

  ```bash
  T=$(curl -s "https://ghcr.io/token?scope=repository:prot10/agentlane-server:pull" | jq -r .token)
  curl -s -o /dev/null -w "%{http_code}\n" -H "Authorization: Bearer $T" \
    -H "Accept: application/vnd.oci.image.index.v1+json" \
    https://ghcr.io/v2/prot10/agentlane-server/manifests/<version>
  ```

  If it were private, the owner changes it on the package page: Package settings, Danger Zone, Change visibility, Public, type the name; it cannot be made private again, and the four docs pages read on 14 Dec 2026 name no API for it.
- On a machine that is not the build machine: `AGENTLANE_VERSION=<version> docker compose pull && docker compose up -d --wait --no-build`, then `curl <address>/healthz`. `compose.yaml` has a `build:` section, so `--no-build` makes sure the pulled image is the one that runs. Use a fresh project name (`-p`) and `down -v` after, so no team data is touched.

## The Dockerfile

- The runtime image is distroless and non-root (uid 65532): no shell, so the health check is `node -e`, and secrets mounted as files must be readable by that user.
- Both base images are pinned by the digest of their multi-platform index. To move to a new Node patch, change the tag and the digest together and say where the digest was read.
- Node runs the `.ts` sources: there is no build step, and `.dockerignore` lets in only the manifests, `packages/protocol` and `packages/server`.

## Lessons

- 14 Dec 2026: `latest` is not in the workflow's tag list on purpose: docker/metadata-action adds it for `type=semver` tags by default (`flavor: latest=auto`), and lowercases the image name (`Prot10` → `prot10`). Both read in its v6.2.0 README and `src/meta.ts`.
- 14 Dec 2026: before tagging, check that both bases still carry the current Node patch (nodejs.org/dist/index.json marks security releases): `docker run --rm gcr.io/distroless/nodejs26-debian13:nonroot@<digest> -e 'console.log(process.version)'`. Pull by digest: a local `:nonroot` tag can be days old. 0.1.0 moved to 26.15.0 for this.
- 14 Dec 2026: the Dockerfile as committed, with `# syntax` and both digests, builds and passes `npm run test:container`; a `linux/amd64` build under emulation runs.

- 15 Dec 2026, first release: the run log has no warning; the Actions cache keeps only QEMU's binfmt image, not the build's layers (the workflow sets no `cache-from`), so each release builds from scratch, about a minute. `0.1.0`, `0.1` and `latest` point to one index; a clean pull on macOS (arm64) ran migrations 001 to 004 and answered `/healthz`.
- 6 Dec 2026: the image was built and tested without the `# syntax` line and the digests, because the machine had no DNS (`docs/testing.md`). The first build with them is the first CI run.
