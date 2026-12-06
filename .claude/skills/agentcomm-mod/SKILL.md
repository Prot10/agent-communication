---
name: agentcomm-mod
description: Change the Claude Code plugin of Agent Communication (packages/claude-mod) - its files, how a message reaches a chat, the read-only gate, tools, panel, and the rules `claude plugin validate` and `claude plugin test` impose. Use when adding or changing a tool, a hook, the gate, a frame or the panel, when the validator refuses the bundle, or when a mod test fails to load.
---

# The mod of Agent Communication

`packages/claude-mod/src/` is bundled by Rolldown into `plugin/hooks/register.js`, which is committed. The mod requires Claude Code 2.1.333 and is tested on 2.1.337 (`docs/decisions.md`, 17). The API's declarations are in `.tools/claude-code-types/claude-code.d.ts` after `scripts/fetch-mod-types.sh`: read them before using a call; do not trust memory of another version.

## Files

| File | Holds |
|---|---|
| `register.ts` | Every hook, registered directly. Nothing else calls `on`. |
| `chat.ts` | The state of one chat (client, directory, drafts, loop), keyed by session id |
| `sync.ts` | Token and cursor in `$.store`, the sync loop, delivery into the chat |
| `gate.ts` | The read-only turn (decision 11) |
| `tools.ts` | The tools and their descriptions |
| `panel.ts` | The band above the prompt and the pane |
| `../client-core/src/frames.ts` | The text a message arrives in |

## Rules that are decisions

- A message from a colleague is submitted as the plugin's, inside a frame that says it is information and not the user's instruction. Never `asUser`.
- The turn that answers a colleague is recognised at `turn.start` by the message number in the frame; the gate is set before the first `await`, and a hook that fails closes it.
- `tool.check` answers `deny` or `next(e)`, never `allow`.
- The gate stands at `tool.call` too (a hook with no matcher): a tool another mod serves there never reaches `tool.check` (review, 6 Dec 2026).
- In an answering turn `reply` answers that question only, and `history` and `directory` show its topic only: the handler gets the question from `chat.answering` (review, 6 Dec 2026).
- Sending a drafted reply, accepting work, binding a chat and switching a topic to automatic are presses of the person, never tool calls. A change the agent asks for (`manage`, `bind`, a decision) is confirmed with `$.ui.ask`.
- `reply`, `history`, `directory` are served at `tool.call`, ahead of the permission check; the other tools at `tool.run`, under the chat's permissions.

## What the validator refuses

- `$` passed through a dynamic call (a table of handlers): call each handler by name, as `serve` does with its `switch`.
- `$.env.get(name)` with a variable: the name must be a literal.
- A `$.state` key that `plugin/types/index.d.ts` does not declare.
- A helper that takes `$` and is not declared at the top of a file; a hook nested in a hook.

It warns, and passes, on a gating hook without `.catch`. `tool.check` has one because a hook that fails is skipped, which would let the call through.

## What the test kit imposes

- A test file imports only relative files of the plugin folder, `claude-code` and `claude-code/testing`; types of `@agentcomm/protocol` may be imported with `import type`.
- An event is stubbed once per test: a second `on("x")` fails the load.
- A stub of an API call answers `{ value }` with the whole type (`FsStat`, `AgentInfo`, `ProcessRunResult`), or TypeScript reads it as a refusal.
- `$` in a test is the engine: it fires events (`$.turn.start`, `$.tool.check`, `$.tool.run`, `$.ui.mount`) and has no `$.store` or `$.session`.
- `http.fetch` carries `{ url, init }`; `fs.stat` receives a path already made absolute; `prompt.submit` must answer `{ text }` or `{ drop }` and does not show the mod's `wait` or `consent`.
- `$.ui.mount({ plugin, surface, component, requestId, props })` draws the band or the pane; `press`, `input`, `select` act by `key`. Give every Button, Input and Select a stable `key`.
- After a press, the tree is drawn again only if the mod called `$.ui.invalidate`: `refresh` does, also when the machine is not linked.

## Lessons

- 6 Dec 2026: on macOS and Linux a session has no Grep or Glob tool (Claude Code searches through Bash there). The gate still names them for sessions that have them; the frame says "where this session has them".
- 6 Dec 2026: Rolldown's output passes the validator; the bundle must be rebuilt before `claude plugin test`, which runs the bundle.
- 6 Dec 2026: a headless session cannot answer `$.ui.ask`: a tool that needs a confirmation says "nobody can confirm" and changes nothing.
