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
- `find({ text })` matches a Box by its children's text too, outermost first: name `type: "Text"` to get the Text and its props. A Text's `text` includes the Text nested in it. A Progress is found as `{ type: "Progress" }`, its words in `props.label`.
- `input({ key, text })` is Enter (`onSubmit`); `kind: "change"` is typing left in the field (`onInput`).
- One mount per surface and `requestId`: `unmount()` the widget seat before mounting the docked pane on the same surface.
- `$.command.run` in a test takes the whole input (`args`, `origin`, `presentation`), and `ui.open` must be stubbed (`{ value: { isPlaced: true } }`) for a command that opens the pane.

## The panel

Its order is the person's (6 Dec 2026): the first line is the state ("1 reply to review, 2 work requests" or "Nothing waits on you"), then the cards that wait for a press (drafts, work requests), the questions owed, the work accepted, the replies awaited, this chat's topic with what it exposes, the other topics, the tasks held and, last and dim, the account. A section with nothing in it is not drawn; an empty state says what to do next. One accent (`permission`) marks what waits for a press, `error` a failure, `warning` automatic mode only. The same sentence says what a bound chat exposes in the consent prompt and in the pane (`exposure` in `tools.ts`).

The pane must be right on `terminal` and on `desktop`: use only the elements both tables have (Box, Text, Button, Input, Select, Link, Progress) and branch on `e.surface` only where a surface paints wrong, as `card` does.

### What the terminal paints (seen, Claude Code 2.1.337, 6 Dec 2026)

- The pane docks at 38 columns in a 110-column terminal and is drawn inline, full width, in a narrow one. `e.props.bodyColumns` is its inner width: a Text of that many `─` is a rule.
- `size` is ignored; `semibold` and `bold` are both bold; `dimColor` is grey. Hierarchy comes from bold, dim, blank rows and order.
- Step gaps are rows: `xs` and `sm` none, `md` and `lg` one. A number is rows down and cells across.
- A Button is `[ label ]`; `variant: "primary"` and `dimColor` change its colour only.
- **A multi-row Input inside a Box with a border or a padding is cut while it has the focus**: one line with an ellipsis, the rest blank, though what is typed is kept. In a plain column it wraps and follows the cursor. So the cards are ruled off on the terminal, not framed.
- A focused Input keeps `submitLabel.length + 4` columns beside it for the hint (`⏎ save`) and wraps in the rest: count the rows with that width.
- An Input's `label` is drawn as `Label: ` before the field and indents every row of a multi-row field; a Select's `label` draws `Label: option ▾`. Leave both out and say it in a dim line above.
- An Input keeps what is typed across a redraw that gives the same `value`; `onInput` gets every change. Send reads the typed text from there, since the person may press Send without Enter.
- `RenderChildren` takes `false`, `null` and `undefined`: write `condition && element`.
- Tab walks the Buttons, Inputs and Selects; Escape closes a pane opened with `closeOnEscape`.

### What the desktop app paints (read in the app's bundle, not seen, 6 Dec 2026)

- `size`: `caption` 12 px, `footnote` 13, `body` 14, `heading` 15, `title` 22 in the title face. `dimColor` is the secondary text colour; `maxLines` clamps.
- Any `borderStyle` is a 1 px rounded border in `borderColor`, and the Box is padded by the app unless it sets a padding: give a framed Box no padding of its own.
- A step name is the app's spacing scale; a number is `ch` across and half a line down.
- Theme colours that exist there: `text`, `inactive`, `subtle`, `error`, `success`, `warning`, `claude`, `permission` (accent). An unknown name is the current colour.
- A `Link` is an anchor only for `https:` and for `http://localhost`, `127.0.0.1`, `[::1]`.
- `placement: "widget"` is the minimised pane: draw the state and nothing to press.

## Seeing the panel

- **Terminal.** Start a stand-in server that answers `/v1/directory`, `/v1/me` and `/v1/sync` with fixed data, then in a folder already trusted (the CLI asks to trust this checkout, and only the person answers that): `AGENTCOMM_TOKEN=x node_modules/.bin/claude --plugin-dir packages/claude-mod/plugin --settings '{"pluginConfigs":{"agent-communication":{"options":{"server_url":"http://127.0.0.1:8099"}}}}'` inside `tmux new-session -d -x 110 -y 50`. `tmux send-keys '/agentcomm' Enter`, then `tmux capture-pane -p` (`-e` for the colours). Tab and Enter press. A `--plugin-dir` session reloads the module by itself when the bundle is rebuilt. Without `AGENTCOMM_TOKEN` it shows the link flow.
- Such a session writes `plugin/tsconfig.json` and `plugin/.claude-plugin/types/` into the plugin folder: delete both afterwards.
- **Desktop app.** Computer use cannot be granted Claude's own window, so an agent cannot look at the pane there: ask the person, with the exact things to look at.
- **The installed copy.** Installed from this checkout as a directory marketplace, the plugin is read from its folder, `packages/claude-mod/plugin` (`claude plugin list --json`: `readFromFolder`); the copy under `~/.claude/plugins/cache/` is not what runs and is not refreshed. `claude plugin update` answers "nothing to update", and `plugin marketplace update` refreshes the listing only. A new build is picked up with `/reload-plugins` in the open chat, or in a new chat: `npm run build -w @agentcomm/claude-mod` first. So a broken bundle in the working tree is what the person's chat loads next: build only what passes `npm run test:mod`.

## Lessons

- 6 Dec 2026: on macOS and Linux a session has no Grep or Glob tool (Claude Code searches through Bash there). The gate still names them for sessions that have them; the frame says "where this session has them".
- 6 Dec 2026: Rolldown's output passes the validator; the bundle must be rebuilt before `claude plugin test`, which runs the bundle.
- 6 Dec 2026: a headless session cannot answer `$.ui.ask`: a tool that needs a confirmation says "nobody can confirm" and changes nothing.
- 6 Dec 2026: the kit checks the tree a hook returns, never the paint. The cut Input above passed every test and was found only by typing into the field in a terminal: look at a new layout there, with the focus on each field.
- 6 Dec 2026: a failure of the sync loop stayed in the panel until the person pressed something. The first sync that works after a failure now reads the directory again (`start` in `sync.ts`), and opening the panel reads it too.
