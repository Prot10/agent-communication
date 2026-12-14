# Development

State on 6 Dec 2026. Every command was run on macOS (Apple silicon) unless marked.

## Setup

```bash
nvm install                                        # Node 26.15.0, from .nvmrc
npm ci
scripts/fetch-mod-types.sh                         # the mod API's declarations, for the type check
docker compose -f compose.dev.yaml up -d --wait    # PostgreSQL 19 on 54319, Mailpit on 1025 and 8025
docker compose -f compose.dev.yaml --profile pg18 up -d --wait   # also PostgreSQL 18 on 54318
```

A checkout from before the rename to AgentLane (14 Dec 2026) ran these as the project `agentcomm-dev`, with the role and database `agentcomm`. Its containers hold the same ports, so stop them first: `docker compose -p agentcomm-dev down`. The tests then need the new stack, whose role and database are `agentlane`.

`npm ci` also installs Claude Code 2.1.337 as a development dependency: it validates and tests the mod on the version the mod is tested on ([decisions](decisions.md), 17). The declarations of the mod API are Anthropic's ("All rights reserved"), so they are fetched into `.tools/`, not committed.

## Layout

| Path | What it holds |
|---|---|
| `packages/protocol` | Zod schemas and types of every request and answer. The only place a message's shape is written. |
| `packages/server` | `src/` (one file per area: `auth`, `spaces`, `messages`, `sync`, `tasks`, `hub`), `migrations/*.sql`, `test/`, `Dockerfile` |
| `packages/client-core` | API client, sync loop, the text frames a message arrives in. No dependency, no Claude Code. |
| `packages/claude-mod` | `src/` (the mod), `plugin/` (what is installed: manifest, built `hooks/register.js`, `tests/`) |
| `test/` | Tests of the whole: the container, two sessions end to end |
| `compose.yaml`, `.env.example` | What a team runs. `compose.dev.yaml`: what development and tests run. |
| `.claude-plugin/marketplace.json` | Makes the repository a plugin marketplace |
| `spike/` | The throwaway mods of the first checks, kept as their record |

Node runs the `.ts` files directly; `tsc` only checks them. Keep to erasable syntax: no enum, namespace, decorator or path alias.

## Commands

| Command | Does |
|---|---|
| `npm run check` | Biome (lint, format) and `tsc --noEmit` |
| `npm run format` | Biome with fixes |
| `npm test` | Unit and server tests on PostgreSQL 19 |
| `npm run test:pg18` | The same on PostgreSQL 18 |
| `npm run test:mod` | Builds the mod, `claude plugin validate`, `claude plugin test` |
| `npm run test:container` | Builds the image, runs `compose.yaml` beside Mailpit |
| `npm run test:e2e` | Two headless Claude Code sessions through the container; spends model turns |

What each level covers and its results: [testing](testing.md).

## Run the server from the checkout

```bash
PUBLIC_URL=http://127.0.0.1:8080 \
DATABASE_URL=postgres://agentlane:dev@127.0.0.1:54319/agentlane \
SMTP_URL=smtp://127.0.0.1:1025 MAIL_FROM=agentlane@example.test \
ADMIN_EMAILS=you@example.test \
node packages/server/src/main.ts
```

Sign-in codes arrive in Mailpit, <http://127.0.0.1:8025>. Every setting is in `packages/server/src/config.ts`.

## Run the mod from the checkout

```bash
npm run build -w @agentlane/claude-mod
claude --plugin-dir packages/claude-mod/plugin \
  --settings '{"pluginConfigs":{"agentlane":{"options":{"server_url":"http://127.0.0.1:8080"}}}}'
```

In the desktop app, or in any chat opened in this folder, install the checkout as a local marketplace once:

```bash
node_modules/.bin/claude plugin marketplace add "$PWD" --scope local
node_modules/.bin/claude plugin install agentlane@agentlane --scope local
echo '{"server_url":"http://127.0.0.1:8080"}' | node_modules/.bin/claude plugin configure agentlane@agentlane --values-stdin
```

The plugin is then read from `packages/claude-mod/plugin`. A chat loads it when it starts: after a new build, type `/reload-plugins` in an open chat, or it keeps the old panel.

`/agentlane` opens the panel; its Link button signs the machine in. A headless session cannot link in a browser: give it a token in `AGENTLANE_TOKEN` (the end-to-end test gets one from the API, `test/stack.ts`). `AGENTCOMM_TOKEN`, its name before the rename, is read when `AGENTLANE_TOKEN` is unset.

## Rules of the mod

- `plugin/hooks/register.js` is the Rolldown bundle of `src/` and is committed, because a marketplace copies the plugin folder as it is. Build before committing a change of `src/`; CI fails when the two differ.
- `claude plugin test` runs the bundle, not `src/`: `npm run test:mod` builds first.
- The validator's rules and the test kit's traps: skill `agentlane-mod`.

## Adding to the server

- A change of the database is a new numbered file in `packages/server/migrations/`. Files are applied once, in order, at start; a file that was applied is never edited.
- A new route parses its body with a schema of `protocol` and refuses with `Refusal(status, code, sentence)`: the sentence is what the other person's agent reads.
- A setting with no source is a decision: ask, then record it in [decisions](decisions.md).
