---
name: agentlane-tests
description: Run and write the tests of AgentLane at each level - server tests on PostgreSQL 19 and 18, the mod under `claude plugin test`, the container, two headless Claude Code sessions end to end - and read their failures. Use before committing, when a test fails, when adding a route, a tool or a rule, or when asked what is covered and what was never tried.
---

# Tests of AgentLane

What each level covers, the last results and what was never tried: `docs/testing.md`. Keep that page true: change it in the commit that changes a result.

| Level | Command | Needs |
|---|---|---|
| Lint, types | `npm run check` | `scripts/fetch-mod-types.sh` once |
| Unit and server | `npm test`, `npm run test:pg18` | `compose.dev.yaml` up (with `--profile pg18` for 18) |
| Mod | `npm run test:mod` | Nothing: no session, no network |
| Container | `npm run test:container` | Docker; ports 18080 and 18025 free |
| End to end | `npm run test:e2e` | Docker, a Claude Code login; spends model turns (0.52 USD on 6 Dec 2026) |

Run the first three before every commit. Run the container test when `packages/server`, `compose.yaml` or the Dockerfile changed. Run the end-to-end test when delivery, the gate, the frames or a tool changed, and say what it cost.

## Writing a server test

- `packages/server/test/helpers.ts`: `start()` gives a server on a database of its own, `team(server)` gives Alice (admin and owner), Bob and Carol in one topic, `send(from, topic, message)` posts a message.
- Test through the routes, as a client does. Reach into the database only to move time (`update tasks set lease_until = …`): the database's clock is the only one.
- Only an invited address can sign in: an outsider is someone invited to another space.
- A new migration changes the list and the table count in `test/db.test.ts`.

## Writing a mod test

- Files in `packages/claude-mod/plugin/tests/`; `fixtures/world.ts` is the world beneath the mod: a store, a clock, one chat in a project folder and a fake server (`world.answer` gives a test's own answer to a call, `world.sync(response)` answers the held sync call).
- The tests run the built `hooks/register.js`, not `src/`: `npm run test:mod` builds first; `claude plugin test plugin` alone tests the old build.
- A test sees what the mod did only through events: the server's calls, the prompts submitted, the rows appended, the tree a mount drew. It does not see the options of `$.prompt.submit` (`wait`, `consent`).
- Rules of the kit and its traps: skill `agentlane-mod`.

## Reading an end-to-end failure

- Each session's whole output is a `.jsonl` file whose path the test prints. Read the `tool_use` and `tool_result` lines first: a refused call names the plugin that refused it.
- "turn 1 did not complete" with no error text: the session cannot reach the model. Check the network and the login before the code.
- The model's wording varies: assert on the server's rows and on a fact in the answer, never on a sentence.

## Lessons

- 15 Dec 2026 (#40): the server logs no request, so to count the calls a panel or a tool makes in a real run, point the chat's `server_url` at a small forwarding proxy that appends `method path status` per call to a file, and read the lines between two marks. Opening History on a page that cut a five-message exchange: 7 calls.
- 15 Dec 2026 (#40): `npm run test:container` checked the health and the user but not the migrations its name promises; it now compares `schema_migrations` inside the compose stack with the files in `packages/server/migrations`. A migration test over existing data belongs in `db.test.ts`: apply the earlier files by hand (`sql.file(...).simple()` and their `schema_migrations` rows), insert rows, then `migrate()`.
- 15 Dec 2026: Docker Desktop was quit by someone else mid-run (`POST /app/quit` in `~/Library/Containers/com.docker.docker/Data/log/host/com.docker.backend.log`). When it is back, containers started with `docker run` and no restart policy stay stopped: `docker start` your own, never another session's.
- 15 Dec 2026 (#24): an invitation now emails the address, so a helper that reads the sign-in code from Mailpit must take the mail whose subject starts with the six digits, not the newest one for that address (`link()` in `test/stack.ts`; the server tests' `signIn()` takes the last mail, sent after the invitation). The e2e run failed at linking Bob until it did.
- 15 Dec 2026 (issue 51): a `DOCKER_CONFIG` with only `{}` in `config.json` has no `cli-plugins`, so `docker build` falls back to the legacy builder, which fails on `COPY packages/client-core/package.json` ("excluded by .dockerignore"). Link the plugins in: `ln -s ~/.docker/cli-plugins "$DOCKER_CONFIG/cli-plugins"`.
- 15 Dec 2026 (issue 51): Mailpit keeps the code mails of an earlier run; a second linking of the same address against a new database read an old code and got no token. Empty the catcher first (`curl -X DELETE <mailpit>/api/v1/messages`).
- 15 Dec 2026: `docker build` stuck at `resolve image config for docker-image://docker.io/docker/dockerfile:1`, with `docker pull` hanging too: the credential helper (user skill `docker-desktop`). Run the container and e2e tests with `DOCKER_CONFIG` set to a config with no helper; the images are public.
- 6 Dec 2026: a headless session on macOS has no Grep or Glob tool, so the read-only turn cannot search the project (`docs/decisions.md`, Open). The end-to-end test lets Bob's chat read the file in a turn of his own first.
- 6 Dec 2026: the image's user shows as `65532` in `docker inspect`, not `nonroot`.
- 6 Dec 2026: with a dead DNS the image was still built by loading the two base images by hand and building the Dockerfile without its `# syntax` line and digests; `docs/testing.md` says so. Say it again whenever a result was obtained that way.
- 14 Dec 2026: to look at the mod in a real Claude Code without touching the person's own link, run it with `--plugin-dir` and `AGENTLANE_TOKEN` (from the server's sign-in flow, as `test/stack.ts` does) in a folder outside the repository: the installed plugin is enabled for the repository's folders only, and a `--plugin-dir` run keeps its own store file (`~/.claude/plugins/store/agentlane_inline-*.json`). A new folder asks to be trusted: choose one under a folder the person already trusts. If the panel loses the keys after a prompt or a reload, ctrl+x then Tab gives them back; check the prompt is empty before typing.
- 14 Dec 2026: an empty `CLAUDE_CONFIG_DIR` has no login (`claude auth status`: `"loggedIn": false`), and copying the login from the Mac's keychain is refused. `claude plugin marketplace add/remove`, `install`, `uninstall` and `configure` work there without one, so install and migration steps are tried there; a chat runs on the person's own login with `--plugin-dir` on the copy the isolated install left in `$CLAUDE_CONFIG_DIR/plugins/cache/<marketplace>/<plugin>/<version>`.
- 14 Dec 2026: to test beside the running dev stack of another checkout, start `compose.dev.yaml` under its own project name with an override file whose `ports: !override [...]` moves the ports, and set `TEST_DATABASE_URL`, `TEST_SMTP_URL` and `TEST_MAILPIT_URL`.
- 15 Dec 2026 (issue 55): a test that waits a fixed time for the server to finish a write fails in CI and never on a fast disk. To make such a flake show, run the file against a PostgreSQL container with throttled writes (`--device-write-bps /dev/vda:8mb --device-write-bps /dev/vdb:8mb --device-write-iops /dev/vda:150 --device-write-iops /dev/vdb:150`) while a loop creates and drops databases beside it, as the other test files do; then wait for a state with `until` from `test/helpers.ts`, never for a number of milliseconds.
- 15 Dec 2026: `sql.end()` of `postgres` 4.2.0 waits for the `LISTEN` connection to end before it ends the pool, so a query started in between still runs and the next one fails with `write CONNECTION_ENDED`. Let held calls answer before ending the pool (the fixture's `stop()` does).
- 15 Dec 2026 (issue 63): to know a sync call is held, wait for `until(() => server.hub.idle === n)`: the calls that read, found nothing and wait for a notification. `hub.waiting` counts a call from before its first query, so on a slow disk a call counted there may still be in its first write and see what the test sends next. The traces that found it: `console.error` lines with `Date.now()` at the call's start, after `update bindings`, after `read` (with `watch.mine`), and in the hub's `LISTEN` callback.
- 15 Dec 2026: macOS has no `timeout`; bound a command that may hang with `perl -e 'alarm 120; exec @ARGV' <command>`. A run of the mod's tests that never ends is a loop with no wait (issue 47).
- 15 Dec 2026 (#22): a real link from a `--plugin-dir` chat without touching `~/.claude`: an empty `CLAUDE_CONFIG_DIR` whose `.claude.json` has `hasCompletedOnboarding: true`, `theme`, and `projects["/private/tmp/<folder>"].hasTrustDialogAccepted: true`; pass `"tui":"fullscreen"` in `--settings` to dock the pane. The chat says "Not logged in" but the band, the pane and the link flow need no model, and `$.store` is `$CLAUDE_CONFIG_DIR/plugins/store/`. Claude Code writes `plugin/tsconfig.json` into the plugin folder at start: delete it before `npm run check`, never commit it.
- 15 Dec 2026 (#22): in a mod test a `http.fetch` hook that throws is skipped ("hook was skipped") and the call goes on; to make the server unreachable, the fixture's `answer` returns `{ deny }`.
- 15 Dec 2026 (#22): stop a server of your own by the PID on its port (`kill $(lsof -ti tcp:<port> -sTCP:LISTEN)`), never by `pkill -f`: other sessions run the same command line, and on macOS options after the pattern become patterns (user skill `zsh-commands`). One such `pkill` stopped the shared tmux server, Docker Desktop and every session's containers.
