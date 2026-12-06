# Testing

Results of 6 Dec 2026 on macOS (Apple silicon), Node 26.14.0, Claude Code 2.1.337, Docker Engine 28.3.2. Commands: [development](development.md).

## Levels and results

| Level | Command | Covers | Result |
|---|---|---|---|
| Unit and server | `npm test`, `npm run test:pg18` | Exchange rules, sign-in and linking with the code read from Mailpit, spaces and rights, every message rule, sync (two chats, rebinding, a lost `LISTEN` connection, two server copies), tasks and decisions, the API client, the sync loop, the frames | 62 pass on PostgreSQL 19 and on 18 |
| Mod, no session | `npm run test:mod` | `claude plugin validate`; with `claude plugin test`: the gate (allowed and refused calls, subagents, a failing hook refuses), the tools, delivery, the panel's presses (Send, edit, Discard, Accept, Decline, mode, Unbind, Link, Unlink) | Validation passes; 13 pass |
| Container | `npm run test:container` | The image, `compose.yaml` with PostgreSQL 19, the health check, the unprivileged user, a sign-in by mailed code, a question and its answer through the API | 2 pass |
| End to end | `npm run test:e2e` | Two headless Claude Code sessions with the mod: Alice's agent asks with `ask`; Bob's bound chat answers in its read-only turn; the answer starts a turn in Alice's chat | 1 pass, 5 model turns, 0.52 USD |

The end-to-end run, from the sessions' own output: Alice's agent called `ask` once ("their chat is open and will read it now"); Bob's chat called `reply` and nothing else in the answering turn; Alice's chat then told her "Bob's agent says the payments service listens on port 8443". Bob's chat was bound through the API and his topic set to automatic, because the consent prompt and the review of a draft need a person.

## Found by the tests

- **A session on macOS or Linux has no Grep or Glob tool.** Claude Code leaves them out there and searches through Bash ([tools reference](https://code.claude.com/docs/en/tools-reference#glob-tool-behavior)); they come back only when the session is started with them in `--tools` or `--allowedTools`. Decision 11 allows Read, Grep and Glob and refuses Bash, so the turn that answers a colleague can open a file it knows of and cannot list or search the project. In the first end-to-end run Bob's agent tried Grep (no such tool), then Bash (refused), and answered "I don't know". Open question in [decisions](decisions.md#open).
- The pane was not drawn again after Unlink (fixed).
- The test kit does not show a test the options a mod passes to `$.prompt.submit` (`wait: false`, `consent`): those are covered by the [spike](spike.md) (`wait: false`, headless) and by the checks at the app.

## How the checks ran on 6 Dec 2026

The Mac's DNS servers did not answer that day. The base images were fetched from the registries by hand and loaded, and the image was built from `packages/server/Dockerfile` without its `# syntax` line and its two digests; the headless sessions reached the model through a local forwarding proxy. The Dockerfile as committed, with the digests, was therefore not built.

## Not tried

- CI (`.github/workflows/ci.yml`) and the release workflow: the repository was not pushed.
- `scripts/fetch-mod-types.sh` as a script; the URL it fetches answered 200.
- The mod in an interactive session: the band, the pane, the consent prompt, a press on a real surface. `claude plugin test` fires the presses on the mod's own tree, not on a screen.
- Linking a machine with a real mailbox and a real browser.
- Installing the plugin from the marketplace.
- The frame of a question was not measured as planned (10 headless runs per wording, counting answers, refusals and refused calls): one wording was used, and it worked in the two end-to-end runs.
- A work request between two real sessions (accepting needs a press), an answer with a question, context for a third member: covered by the server and mod tests, not end to end.
- A task claim that expires between two real sessions: server tests only.
- The server behind a proxy, on Linux, on amd64, or against a PostgreSQL other than the one of `compose.yaml`.
- `/clear`, a resumed chat and a second machine of the same person with the product mod.

The checks that need a person at the app are listed in [decisions](decisions.md#to-try).
