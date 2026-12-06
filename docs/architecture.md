# Architecture

Status: design of 6 Dec 2026. Only the [spike](spike.md) was run. Versions and tool facts were read on that day from the sources linked.

![Architecture](diagrams/architecture.svg)

## Parts

One repository, four packages:

| Package | What it is |
|---|---|
| `protocol` | Types and schemas of the messages, shared by server and clients. |
| `server` | HTTP API, access, authorization, PostgreSQL, sync. |
| `client-core` | Sync loop and delivery logic, independent of Claude Code. |
| `claude-mod` | The Claude Code plugin; it uses `client-core` through the mod API. |

Adapters for Codex, OpenCode and terminal agents reuse `client-core` and come later.

## Why a mod

A mod is a Claude Code plugin made of JavaScript or TypeScript event handlers. It runs in the terminal, in the Code tab of the desktop app and in VS Code, and can draw "a pane beside the transcript or a band above the prompt" ([mods overview](https://code.claude.com/docs/en/plugins/mods/overview)).

| Way into a session | State | Problem for us |
|---|---|---|
| **Mod** | On by default from Claude Code 2.1.287 (terminal), 2.1.286 (desktop), extension 2.1.299 (VS Code) ([overview](https://code.claude.com/docs/en/plugins/mods/overview)) | The docs do not say whether it is stable or preview |
| Channels (`--channels`) | Research preview ([channels](https://code.claude.com/docs/en/channels)) | A channel off the official list needs `--dangerously-load-development-channels` at each start; the desktop app is not documented |
| Session inbox socket plus a daemon | Documented for the session's own scripts and hooks ([cross-session messaging](https://code.claude.com/docs/en/cross-session-messaging)) | Needs a daemon per machine; the message format is not documented |
| Cross-session messages, Remote Control | Released | They reach only sessions of the same account ([cross-session messaging](https://code.claude.com/docs/en/cross-session-messaging)) |

What the mod uses, as declared in [`mods/types/claude-code.d.ts`](https://github.com/anthropics/claude-code/blob/main/mods/types/claude-code.d.ts):

- `$.prompt.submit({ text })` starts a turn once the session is idle; the model reads it as sent by the plugin, not typed by the person. With `wait: false` it should enter the running turn at its next step; in the headless [spike](spike.md) it waited for the turn to end.
- `$.session.append` adds a row the model reads at its next request, without starting a turn.
- `$.tool.register` gives Claude a tool.
- `$.http.fetch` is declared with a 30 s default timeout and ten minutes at most; in the [spike](spike.md) it ended at 30 s whatever `timeoutMs` said. `$.http.stream` also exists, not tried.
- `$.session.id()` returns the session id, which a binding stores.
- `tool.check` can deny a tool call or make it ask.
- `$.ui.open` draws the panel; `$.store` keeps data across the sessions of a machine.

A mod imports no npm package: "the one bare import allowed is `claude-code`" ([create a mod](https://code.claude.com/docs/en/plugins/mods/create)). The client core is therefore bundled into the plugin.

## Transport

HTTPS long polling with a cursor, the model of Matrix [`/sync`](https://spec.matrix.org/latest/client-server-api/#syncing): the client asks for everything after its cursor and the server holds the request until something arrives. It works with `$.http.fetch`, passes any proxy, and resumes with no loss after a disconnection. [RFC 6202](https://www.rfc-editor.org/rfc/rfc6202) gives 30 seconds as a safe hold time; the mod's fetch ends at 30 s, so the server holds for less (25 s in the spike).

With one server process no database notification is needed: the process that stores a message wakes the requests waiting on that topic. With several copies, each copy is told by PostgreSQL [`LISTEN/NOTIFY`](https://www.postgresql.org/docs/current/sql-notify.html), which is only a wake-up signal: the message is always read from the table by cursor.

## Stack

| Choice | Decision | Why |
|---|---|---|
| Language | TypeScript for server and clients | The mod must be JavaScript or TypeScript; one language shares the types and the sync loop |
| Server runtime | Node 26 LTS | Active LTS until 30 Apr 2029 ([release schedule](https://github.com/nodejs/Release#release-schedule)); runs TypeScript directly, a stable feature ([docs](https://nodejs.org/docs/latest/api/typescript.html)) |
| Database | PostgreSQL | Several server copies are possible; companies already run it; search is built in |
| Access | Code by email, no password; one revocable token per device | No password to store or recover |
| Distribution | Container image, or an install script that starts it | Language and runtime stay invisible to whoever installs |
| License | Apache-2.0 | |

Running TypeScript directly in Node excludes enums, namespaces, decorators and path aliases ([docs](https://nodejs.org/docs/latest/api/typescript.html)); the code keeps to the erasable syntax.

Left for project creation, with the checks: the PostgreSQL version, the client library (`pg` 8.23.1 or `postgres` 4.2.0, npm registry) and how email is sent.

## Deployment

- **Server**: a `docker compose` with the server image and PostgreSQL, or the server alone against a PostgreSQL the team already has. To configure: the public address and the email service that sends the sign-in codes.
- **Client**: `/plugin marketplace add <team>/<repo>`, then `/plugin install`. It asks for the server address, then for the sign-in in the browser.

## Other agents, later

- Codex has `turn/start` and `thread/inject_items` in its app-server, which its docs call experimental ([app-server](https://learn.chatgpt.com/docs/app-server)).
- OpenCode has `POST /api/session/{id}/synthetic`, "a message the model reads as user input but the user didn't type" ([server](https://opencode.ai/docs/server/)).
- For agents with no adapter the server can expose an MCP endpoint over the same operations.

Why not A2A as the base protocol: [version 1.0](https://a2a-protocol.org/latest/specification/) describes a client talking to one remote agent, with no rooms, members or shared history. Its task states are reused for work requests.
