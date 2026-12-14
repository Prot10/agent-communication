---
name: agentcomm-setup
description: Set up a checkout of Agent Communication to work on it - Node 26, dependencies, the mod API's type declarations, PostgreSQL and Mailpit, running the server and the mod from the checkout. Use when starting work in this repository on a new machine, when `npm run check` cannot find `claude-code`, or when the tests cannot reach PostgreSQL or Mailpit.
---

# Set up Agent Communication for development

Full reference: `docs/development.md`. Decisions and their reasons: `docs/decisions.md`.

## Steps

1. Node 26.14.0 (`.nvmrc`). Do not change the person's default Node: `nvm install` then `nvm use` in this shell, or unpack Node into `.tools/node` (git-ignored) and put `.tools/node/bin` first in `PATH` for your commands.
2. `npm ci`. It also installs Claude Code 2.1.337, the version the mod is tested on; `node_modules/.bin/claude` is that one, whatever `claude` the person runs.
3. `scripts/fetch-mod-types.sh`: the declarations `tsc` needs for `packages/claude-mod`. They are Anthropic's and are not committed.
4. `docker compose -f compose.dev.yaml up -d --wait` (add `--profile pg18` for PostgreSQL 18). PostgreSQL 19 on 127.0.0.1:54319, 18 on 54318, Mailpit on 1025 (SMTP) and 8025 (web).
5. `npm run check && npm test && npm run test:mod`. All three pass on a healthy checkout.

## Before changing anything

- Read `docs/decisions.md`. A rule or a number there was decided by a person, with its date: do not change one because another seems simpler. A choice it does not cover is a question for the owner, then a new row.
- `README.md` stays short: ask before adding to it.
- Never commit a key, a token, a login, a chat export or a private message. `.env` and `secrets/` are git-ignored; `.env.example` holds no secret.
- No Claude attribution in commits or pull requests; a branch name never starts with `claude`.

## Lessons

- 14 Dec 2026: a server from the checkout listens on `PORT` (8080 by default); `PUBLIC_URL` only names the address it writes in links. A second server beside another session's needs both, and a database of its own (`create database …` in the dev PostgreSQL).
- 6 Dec 2026: `npx -y @anthropic-ai/claude-code@2.1.337` hangs with no network even when the package is in the npm cache. Use `node_modules/.bin/claude`.
- 6 Dec 2026: Biome rewrites `package-lock.json` if it is not excluded (`biome.json` excludes it). npm writes the lockfile with the indentation of `package.json`.
- 6 Dec 2026: other projects' containers run on the same Docker Desktop. Never restart Docker to fix this project; its compose projects are `agentcomm-dev`, `agentcomm-test` and `agentcomm`.
