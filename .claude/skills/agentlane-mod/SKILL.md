---
name: agentlane-mod
description: Change the Claude Code plugin of AgentLane (packages/claude-mod) - its files, how a message reaches a chat, the read-only gate, tools, panel, and the rules `claude plugin validate` and `claude plugin test` impose. Use when adding or changing a tool, a hook, the gate, a frame or the panel, when the validator refuses the bundle, or when a mod test fails to load.
---

# The mod of AgentLane

`packages/claude-mod/src/` is bundled by Rolldown into `plugin/hooks/register.js`, which is committed. The mod requires Claude Code 2.1.333 and is tested on 2.1.337 (`docs/decisions.md`, 17). The API's declarations are in `.tools/claude-code-types/claude-code.d.ts` after `scripts/fetch-mod-types.sh`: read them before using a call; do not trust memory of another version.

## Files

| File | Holds |
|---|---|
| `register.ts` | Every hook, registered directly. Nothing else calls `on`. |
| `chat.ts` | The state of one chat (client, directory, drafts, loop), keyed by session id |
| `sync.ts` | Token and cursor in `$.store`, the sync loop, delivery into the chat |
| `gate.ts` | The read-only turn (decision 11) |
| `tools.ts` | The tools and their descriptions |
| `shapes.ts` | The topics' colours (`tagger`) and the shapes every surface is drawn with (`pill`, `frame`, `card`, `tabs`) |
| `panel.ts` | The band above the prompt, the pane (its whole-pane states, then the tabs from `panel/`), the hint line, and `cards`: the cards and presses they share with the transcript |
| `panel/layout.ts` | The tab strip over the open tab (`strip`, `TAB`), and the sizes of a field (`rowsFor`, `hintColumns`, `SAVE`) |
| `panel/inbox.ts`, `waiting.ts`, `topics.ts`, `tasks.ts`, `account.ts` | One tab each: its cards, drawn from `cards` and the presses of `panel.ts` |
| `panel/history.ts` | A topic's history, drawn instead of the tabs while `$.state` `history` names a topic; History on the topic's card (`topicActions`) opens it. The data comes from `topicView` in `client-core/src/topic.ts` |
| `rows.ts` | The agent's `ask` and `reply` calls as cards in the transcript; `exchangeCard`, an exchange as one card |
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

- A test file imports only relative files of the plugin folder, `claude-code` and `claude-code/testing`; types of `@agentlane/protocol` may be imported with `import type`.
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

Andrea, 6 Dec 2026, on a first panel that was one long list: too disorganised; it must be much more visual, with tabs, cards and a colour for each topic, and one glance must be enough. The same sentence says what a bound chat exposes in the consent prompt and in the pane (`exposure` in `tools.ts`). So the pane is five tabs, and each thing in a tab is one card:

| Tab | Holds | Count on the tab |
|---|---|---|
| Inbox | What waits on the person: drafts to review, work requests, questions with no draft | Yes |
| Waiting | What they asked and has no reply yet | Yes |
| Topics | One card a topic: who answers, the mode, the members, Bind or Unbind | No |
| Tasks | Work they accepted and tasks their chat holds | Yes |
| Account | Name, server, machines, Unlink | No |

A card opens with its topic's pill (`Space/topic` on the topic's colour), then what it is in bold ("Reply to review", "Work request", "Question"), its states as outlined pills, a dim line saying who, the text, and its presses. A draft is read first: Send, Edit, Discard; Edit opens the field with Save and Cancel, so what is sent is always what the card shows. A tab with nothing says what to do next. The Inbox opens with what it holds, by kind, when that is more than one thing; in the pane a message's words longer than four rows fold under More (`panel/fold.ts`), a draft never (issue 30). The open tab's cards are the pane's one `overflowY: "scroll"` Box (`strip` in `panel/layout.ts`): add no second one. Not linked, linking and a server that does not answer are whole-pane states with no tabs.

### What the mod UI offers for this (declarations of 2.1.337, read 6 Dec 2026)

- **No tabs, card, badge or icon element.** Every surface has Box, Text, Button, Input, Select, Link, Code, Markdown, Progress; the desktop adds Svg, Image, Client, Shader (`interface Elements`, line 5637). The rest is built from these.
- **Tabs** are a row of Buttons and one value in `$.state` (line 4897): a `get` made while `ui.render` draws subscribes the pane, so a `set` from `onPress` draws it again with no `$.ui.invalidate`. The key must be declared in `plugin/types/index.d.ts` and its ref written as literals. Every tab is `plain`; the open one holds a Text underlined, and bold on the terminal; the others are `dimColor`. Never mark the open tab `inverse` on the terminal: the focus is drawn inverted there, and two tabs then look open (seen 14 Dec 2026, issue 50). Never `variant: "primary"` with `plain`: both surfaces then draw it like the others (line 1666, and the desktop's stylesheet).
- **Colours.** `Color` is a theme key or any string (line 2379). The desktop passes through `#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb()` and `hsl()`, maps the ANSI names (`red`, `blueBright`, ...) to its own palette, and draws anything else in the current colour; the terminal takes hex too and rounds it to the palette the terminal has. A raw colour does not follow the theme, so it must read on light and on dark by itself.
- **A topic's colour** (`tagger` in `shapes.ts`): eight fills, the dark steps of the data-viz skill's categorical palette, which pass its validator on a white and on a `#191919` surface; the ink on them is always `#191919` (4.7:1 or more on each). The id picks the fill and takes the next free one when an older topic has it: up to eight topics get eight colours, the same on every machine of the person. The name is always written on the fill, so the colour is never the only sign.
- **A pill.** Terminal: a Text with `backgroundColor` and `color` (line 19648), a space each side. Desktop: a Box with `borderStyle: "round"`, `borderColor` and `backgroundColor` alike, `paddingX: 1`, `paddingY: 0`, and a `caption` Text inside: a border is the only way to a rounded corner there. A state is the same without the fill, in a theme key (`permission`, `warning`, `inactive`).
- **A card.** Desktop: a Box with `borderStyle: "round"`, `borderColor` the topic's colour and `backgroundColor` the same colour at 8% (`#rrggbb14`); the app pads a bordered Box by itself. Terminal: no frame (the cut field, below), the pill opens the card and a blank row closes it.
- A Button whose children hold a Box is a card that presses as a whole (line 1601): not used, since a card here holds several presses.

The pane must be right on `terminal` and on `desktop`: use only the elements both tables have and branch on `e.surface` only where a surface paints differently, as `pill`, `frame` and `tabs` do.

### Layout and state the mod API offers (declarations of 2.1.337, read 14 Dec 2026, issue 30)

Lines in `.tools/claude-code-types/claude-code.d.ts`. "Seen" means tried in a terminal; the rest is read only.

| Need | What there is | Where |
|---|---|---|
| Wrapping | Box `flexWrap` (1399); Text `wrap`: `wrap`, or one row cut at the end, start or middle (19711; the desktop and VS Code always cut the end); Text `maxLines`, the last row ending in an ellipsis (19718) | BoxProps, TextProps |
| Widths | Box `width`, `minWidth` (1412, 1414), `flexGrow`, `flexShrink` (1397); no `maxWidth`. Button and Select take no size or flex prop: wrap one in a Box | 1316, 1581, 16484 |
| A select's words | `options: { value, label }` only (16471); `label` draws `Label: option ▾`. A long option is cut | 16484 |
| The pane's room | `Pane` props: `bodyColumns` (16141), `placement` `dock`, `inline`, `widget`, `full` (16159), `scroll.bodyRows` the rows the body may show and `scroll.offset` (16181; `SiteScroll` 18650), `isFocused` (16130) | 16117 |
| Asking for room | `$.ui.open({ columns })`: the dock's width, at most 45% of the terminal and at least 24, a width the person set wins (10997); `rows`: the inline block's height, a third of the window when left out (10984). A request, not a grant | `PaneOpenArgs` 10913 |
| Tabs | No element: a row of Buttons and a value in `$.state` (4906); a `get` while drawing subscribes, a `set` from a press draws again (4900); `lasts: "transcript"` keeps it with the conversation (4934); `StateFamily` gives one value per id, as an open card per message (18940) | 4895 |
| Something that opens and closes | No disclosure element. A press that flips a value (`$.state`, or a module `Map` and `redraw`), or on graphical surfaces a Box drawn `display: "none"` with `hover: { display: "flex" }` inside a keyed Box (1325, 1334, 1457) | |
| A fixed header, and "more below" | A Box with `overflowY: "scroll"` in a `Pane` is the part that scrolls: what is above it stays, and a row under it counts the rest. One a tree; terminal only, other surfaces scroll the whole tree (1456). Seen 14 Dec 2026: docked and inline, the strip stayed and `↑ 15 more · ↓ 8 more` showed. `$.ui.scroll` reveals a key or an end (3485) | 1444 |
| Text that can be copied | No selectable prop. `$.ui.copy({ text, surface })` puts text on the clipboard of the surface that pressed (3515); `$.ui.selection()` reads what the person selected on screen (3529) | |
| Keys | Button `hotkey`, one character, while the pane or band holds the focus (1631); `autoFocus` on Button, Input, Select (1687, 8370, 16510) | |

### What the terminal paints (seen, Claude Code 2.1.337, 6 Dec 2026)

- The pane docks at 39 columns in a 110-column terminal and is drawn inline, full width, in a narrow one. `e.props.bodyColumns` is its inner width.
- `size` is ignored; `semibold` and `bold` are both bold; `dimColor` is grey. Hierarchy comes from bold, dim, blank rows and order.
- Step gaps are rows: `xs` and `sm` none, `md` and `lg` one. A number is rows down and cells across.
- A Button is `[ label ]`; `variant: "primary"` and `dimColor` change its colour only. `plain` draws the label alone; a Text child with `inverse` makes it a highlighted chip.
- The dock holds 39 cells: "Inbox 3 Waiting 2 Topics Tasks 2 Account" is 40, so the last tab wraps when three tabs carry a count. Keep tab names short.
- After a press that redraws the pane the focus may be back at the prompt: check where the focus is (`capture-pane -e`, the inverted element or the `⏎` hint) before `send-keys` of text, or it is submitted to the model.
- **A multi-row Input inside a Box with a border or a padding is cut while it has the focus**: one line with an ellipsis, the rest blank, though what is typed is kept. In a plain column it wraps and follows the cursor. So a card has no frame on the terminal.
- A focused Input keeps `submitLabel.length + 4` columns beside it for the hint (`⏎ save`) and wraps in the rest: count the rows with that width.
- An Input's `label` is drawn as `Label: ` before the field and indents every row of a multi-row field; a Select's `label` draws `Label: option ▾`. Leave both out and say it in a dim line above.
- An Input keeps what is typed across a redraw that gives the same `value`; `onInput` gets every change. A Save button reads the typed text from there: a press does not carry the field.
- `RenderChildren` takes `false`, `null` and `undefined`: write `condition && element`.
- Tab walks the Buttons, Inputs and Selects; Escape closes a pane opened with `closeOnEscape`.

### What the desktop app paints (read in the app's bundle, not seen, 6 Dec 2026)

- `size`: `caption` 12 px, `footnote` 13, `body` 14, `heading` 15, `title` 22 in the title face. `dimColor` is the secondary text colour; `maxLines` clamps.
- Any `borderStyle` is a 1 px rounded border in `borderColor`, and the Box is padded by the app unless it sets a padding: give a framed Box no padding of its own.
- A step name is the app's spacing scale; a number is `ch` across and half a line down.
- Theme colours that exist there: `text`, `inactive`, `subtle`, `error`, `success`, `warning`, `claude`, `permission` (accent). An unknown name is the current colour.
- A `Link` is an anchor only for `https:` and for `http://localhost`, `127.0.0.1`, `[::1]`.
- `placement: "widget"` is the minimised pane: draw the state and nothing to press.
- Buttons: the default one is filled (secondary fill, control height); `variant: "primary"` is the app's primary fill; `plain` is a bare label with a ghost hover, and ignores `variant`; `dimColor` is the secondary text colour until hovered.

## The chat's own surfaces (issue 11, 6 Dec 2026)

Andrea: what the main chat shows besides the pane must be clear and actionable, with buttons where they are needed. One design: every surface draws the cards of `cards()` in `panel.ts`, from the shapes of `shapes.ts`.

| Surface | What the mod draws there | Presses |
|---|---|---|
| Band (`AbovePrompt`) | The first thing to settle as its card, cut to three lines: a draft, else a work request this chat answers; under it the counts when more waits. Nothing while the pane is shown (`$.ui.panes()`) | Send, Edit (opens the pane on the field), Discard; Accept, Decline; Open panel |
| Transcript, `ToolUse` of `ask` | `exchangeCard` in `rows.ts`: the Waiting tab's card, "Your question", `Waiting`, `Asked back` or `Answered` (the number is read back from the tool's answer with `askedSeq`), then each reply of the exchange that reached the chat, whole, with who sent it and its number (issue 27) | None |
| Transcript, `ToolUse` of `reply` | The colleague's question it answers, whole, when the chat holds it; under it the draft's card while the draft exists, then one dim line: sent, or discarded | Send, Edit, Discard |
| Transcript, `ToolResult` of both | An empty Box: the card says what the result says | |
| Toast (`$.ui.toast`) and `$.ui.notify` | `announce` in `chat.ts`: an answer or a result arrived, a work request this chat answers, a draft waits. The notification is skipped when `$.state.get({ plugin: "engine", key: "focus" })` says `focused` | A toast is text only |
| Hint line (`PromptHint`, `tail`) | "AgentLane: waiting on Bea and Luca" | None; the terminal alone draws a `tail` |

What the declarations of 2.1.337 give outside the pane, with their lines in `.tools/claude-code-types/claude-code.d.ts`:

| Surface | Holds | Where |
|---|---|---|
| `AbovePrompt` (15740), `AbovePromptList` | Any tree: Box, Text, Button, Input, colours; the person focuses it with ctrl+x tab or a click and collapses it; taller than `maxRows`, it scrolls | Every surface |
| `ToolUse` (15178), `ToolResult` (15246) | Any tree in the row's place; props give `tool`, `input`, `isRunning`, `isErrored`, `output`; pass when `isExpanded` | Every surface; mobile wants plain Text or a bordered Box |
| `UserMessage` (15033) | Any tree; `origin` says whose prompt it is | Every surface, but never for the mod's own prompt (below) |
| `$.ui.place` (3450) and `Placed` (16201) | A row of the mod's at the transcript's end, display only, gone on resume | Every surface |
| `$.session.append` with a `name` (16519) | A named row drawn at `{ plugin, component }` | Terminal only |
| `$.ui.toast` (3332; options 20590) | Text, 4 s by default; `place: "bar"` with `key` and `priority` for one line on the notification bar | A box over the transcript's top right corner in the terminal; headless and remote hosts get the text |
| `$.ui.notify` (3355; options 9873) | Text and a title, through the person's notification channel; `delayMs` with `untilBack` for someone who left, on a host | `no-channel` inside tmux |
| `$.ui.status` (3379) | One pinned text line a plugin | Terminal: warning colour, a warning sign and the plugin's name before it |
| `PromptHint` (15605) | `tail`: dim text at the end of the hint line; or a rewrite of the line | `tail` on the terminal only |
| `StatusLine` (15651), `Placeholder` (15698), `Welcome`, `SessionMode` | Text, or Box, Text and Link for the status line; never the keys | Terminal only |
| `BesidePrompt` (15883) | Box, Text and Client in a small cell right of the prompt; no keys | Fullscreen terminal and desktop |
| `$.ui.ask` (3307) | The engine's own question dialog, 2 to 4 options | Rejects headless |

## Seeing the panel

- **Terminal.** Start a stand-in server that answers `/v1/directory`, `/v1/me` and `/v1/sync` with fixed data, then in a folder already trusted (the CLI asks to trust this checkout, and only the person answers that): `AGENTLANE_TOKEN=x node_modules/.bin/claude --plugin-dir packages/claude-mod/plugin --settings '{"pluginConfigs":{"agentlane":{"options":{"server_url":"http://127.0.0.1:8099"}}}}'` inside `tmux new-session -d -x 110 -y 50`. `tmux send-keys '/agentlane' Enter`, then `tmux capture-pane -p` (`-e` for the colours). Tab and Enter press. A `--plugin-dir` session reloads the module by itself when the bundle is rebuilt. Without `AGENTLANE_TOKEN` it shows the link flow.
- Such a session writes `plugin/tsconfig.json` and `plugin/.claude-plugin/types/` into the plugin folder: delete both afterwards.
- 14 Dec 2026: where the plugin is also installed for the folder, a `--plugin-dir` session overrides the installed copy, but pass `--settings '{"enabledPlugins":{"agentlane@agentlane":false}}'` too and give `AGENTLANE_TOKEN`: the debug log then says the installed one is `enabled=false; will NOT register`, and the person's own link is never read.
- 14 Dec 2026: every `--plugin-dir` run, whatever its folder, keeps `$.store` in one file, `~/.claude/plugins/store/agentlane_inline-<hash>.json` (the installed copy has its own). Test sessions on different servers share its `token`, `cursor:*` and `draft:<seq>` keys: a draft of one test database overwrites another's with the same number and vanishes from the panel (its `userId` no longer matches). Move a test database's message numbers up (`select setval('messages_seq_seq', 30000)`) and always give `AGENTLANE_TOKEN`.
- Binding a topic to the test chat delivers what waits in it as answering turns: the model drafts replies (read-only turns, they cost model use).
- The pane opens with the focus; Tab's first stop is the first tab and Enter presses it. Tab ×n then Enter opens the n-th tab.
- **Desktop app.** Computer use cannot be granted Claude's own window, so an agent cannot look at the pane there: ask the person, with the exact things to look at.
- **The installed copy.** Installed from this checkout as a directory marketplace, the plugin is read from its folder, `packages/claude-mod/plugin` (`claude plugin list --json`: `readFromFolder`); the copy under `~/.claude/plugins/cache/` is not what runs and is not refreshed. `claude plugin update` answers "nothing to update", and `plugin marketplace update` refreshes the listing only. A new build is picked up with `/reload-plugins` in the open chat, or in a new chat: `npm run build -w @agentlane/claude-mod` first. So a broken bundle in the working tree is what the person's chat loads next: build only what passes `npm run test:mod`.

## Lessons

- 15 Dec 2026 (#40), tmux: to know which element has the focus, read `tmux capture-pane -p -e` through `cat -v` and look for an inverted run: a focused tab shows as `[7m`, a focused Button as `[1;7m` (a grep for `1;7m` alone misses the tabs). After `tmux resize-window` the inline pane loses the focus; `/agentlane` again gives it back with the view kept (the History stayed open), and Up or Home then scroll it to its top.
- 15 Dec 2026 (#40): starting Claude Code 2.1.337 with `--plugin-dir packages/claude-mod/plugin` wrote an untracked `plugin/tsconfig.json` (`extends ./.claude-plugin/types/tsconfig.json`). Delete it before committing; it is not the project's.
- 6 Dec 2026: **a mod cannot draw the row of its own prompt.** For the `UserMessage` row of a text the mod sent with `$.prompt.submit`, Claude Code 2.1.337 skips that mod's `ui.render` hooks, at the submit and at every later redraw; the debug log says `ui.render skipped: re-entry (the plugin's own code raised it; origin agentlane)`. The person's own prompts and the tool rows reach the same hooks. So a colleague's message stays the frame the agent reads. Ways out, none taken: a `Placed` row beside the frame (it would say the message twice), a shorter frame with the handling rules in a `$.session.append` row (changes client-core and what the security notes say of the frame).
- 14 Dec 2026: **still true in 2.1.341 and 2.1.347.** Their declarations of `UserMessage` are the same as 2.1.337's, and both binaries still hold the `re-entry (the plugin's own code raised it ...)` skip. In the code of 2.1.337 the skip takes all of a plugin's hooks when the plugin's code outside a hook raised the event, as the sync loop's `$.prompt.submit` is, and only the calling hook when a hook raised it; whether a prompt submitted from inside a hook keeps that for its row's later draws was not tried. A colleague's words are therefore shown in the `ask` and `reply` cards, from the messages `sync.ts` keeps (`message:<person>:<seq>` in `$.store`).
- 14 Dec 2026, a throwaway mod in a real chat of 2.1.337: a `$.prompt.submit` made inside a `ui.render` or a `turn.complete` hook is skipped as re-entry for its row just as one from the sync loop is ("the plugin's own code raised it"); one inside a `command.run` hook is refused ("it would wait on the turn this hook is holding"), `wait: false` too. A `$.session.append` user row reaches the model as a `plugin_note` attachment "sent beside" the next prompt, not inside it (the session's transcript file shows both). So nothing hides the frame's rules from the person while the agent reads the same text (issue 54).
- 6 Dec 2026: `$.ui.status` is not a quiet label: the terminal draws it in the warning colour behind a warning sign and the plugin's name, and it stays after a hot reload until the session ends. The quiet place is `tail` on `PromptHint`.
- 6 Dec 2026: a row of the transcript the mod draws needs its own blank line above and two columns of indent on the terminal (`marginTop: 1`, `paddingLeft: 2`), or it sticks to the row before and to the left edge. The result's row is a separate site, `ToolResult`: an empty Box takes it away.
- 6 Dec 2026: a button in the transcript takes no key, and the terminal outside fullscreen has no pointer: there the band is where the person presses (ctrl+x tab, Tab, Enter). Rows already printed were drawn again at a resize, not when the mod was rebuilt.
- 6 Dec 2026: the band's hook must pass (`next(e)`) while the pane is shown, or the same card stands twice on screen; closing the pane draws the band again, docked and inline.
- 6 Dec 2026, test kit: answer `ui.toast`, `ui.notify`, `ui.panes` and `state.get` for `{ plugin: "engine" }` (its answer is `{ value: { value, version } }`) beneath the mod, as `fixtures/world.ts` does; a test's `on(...)` must be registered before its first call on `$`; a hook that passed draws nothing, so give `ui.render` a stub beneath the mod to see that it passed.
- 6 Dec 2026, scratch session: `--debug-file <path>` shows which hook settled or was skipped for each drawing. The agent's own tools need `--allowedTools mcp__agentlane__ask` there, since nobody answers the permission prompt. Type a long prompt and send Enter as a second `send-keys`, or the Enter is taken as part of the paste. Never `pkill -f "node server.mjs"`: other servers on this Mac match; keep the stand-in's pid.

- 14 Dec 2026, scratch session beside the person's installed plugin: `--plugin-dir` overrides the installed copy, but pass `"enabledPlugins":{"agentlane@agentlane":false}` in `--settings` too and check the debug log says it "will NOT register"; `AGENTLANE_TOKEN` keeps the person's stored token unread. The `--plugin-dir` copy keeps its `$.store` in `~/.claude/plugins/store/agentlane_inline-*.json`, one file for every checkout on the machine, so drafts (`draft:<seq>`) of two test servers can overwrite each other; the installed copy has its own file.
- 14 Dec 2026: **never start a server call from a `ui.render` hook.** Claude Code 2.1.337 aborts every call a drawing started once a newer drawing replaces it (`ui.render: superseded`), and a pane is drawn many times a second, so such a read fails at random; the test kit aborts nothing and passes. Read from the press (`onPress`) or from another event; when a drawing finds data missing, hand the read to `setTimeout(…, 0)`, which outlives the drawing (`panel/history.ts`, `readLater`).
- 14 Dec 2026 (issue 46): **a press must not await a long flow.** A hook has 10 s of its own time (`HookBudget.ms`), `$.clock.sleep` counts against it as no other `$` call does, and `Button.onPress` says the press waits for a returned promise; a press that awaited the link's polling was reported "ui.press hook skipped: ran past its 10s budget". Start the flow with `void`, keep its state in `chat` (with a flag against a second press) and redraw; the work goes on after the hook returns, as the sync loop does (`linkPress` in `panel.ts`). In a mod test, `await` the press itself before moving the clock: a press that awaits the flow then times out.
- 14 Dec 2026, tmux: Tab at an empty prompt takes the suggestion shown there as typed text, and Enter would send it. Open the pane with `/agentlane` (it takes the focus) before walking it with Tab; clear a prompt with ctrl+u. The inline pane has a height of its own and scrolls: a press below it is reached by Tab, PageDown or End.
- 6 Dec 2026: on macOS and Linux a session has no Grep or Glob tool (Claude Code searches through Bash there). The gate still names them for sessions that have them; the frame says "where this session has them".
- 6 Dec 2026: Rolldown's output passes the validator; the bundle must be rebuilt before `claude plugin test`, which runs the bundle.
- 6 Dec 2026: a headless session cannot answer `$.ui.ask`: a tool that needs a confirmation says "nobody can confirm" and changes nothing.
- 6 Dec 2026: the kit checks the tree a hook returns, never the paint. The cut Input above passed every test and was found only by typing into the field in a terminal: look at a new layout there, with the focus on each field.
- 6 Dec 2026: a failure of the sync loop stayed in the panel until the person pressed something. The first sync that works after a failure now reads the directory again (`start` in `sync.ts`), and opening the panel reads it too.
- 14 Dec 2026: a second pane (`$.ui.open` with another id) opened from a press inside the panel is placed as a background tab of the dock, not shown: `focus` raises a pane only over an empty prompt. A form opened from the panel draws in the panel's place instead (`panel/manage.ts`, through the Pane hook in `register.ts`).
- 14 Dec 2026: a press reads a field from what `onInput` stored, read again inside the press: a closure over the value computed at the last drawing misses text submitted with Enter before any redraw (the kit's `input({ key, text })` sends no change first). To empty a field after a press, change its key (`key-${round}`).
- 14 Dec 2026, terminal: a Select is not inverted when it has the focus (a focused Button or tab is); Enter opens it, the arrows move, Enter chooses. Send each key on its own with a pause, or the choice is lost.
- 14 Dec 2026: the plugin's icon is `plugin/.claude-plugin/icon.png`, the path `claude plugin validate` itself names in its `ICON_MISSING` warning (a square PNG or JPEG of 512 to 2048 px, under 2 MB; no SVG or WebP). No `icon` field is needed in `plugin.json` for that path.
- 15 Dec 2026 (issue 51): **`npm run test:mod` validates the bundle before it builds it** (`validate`, then `test` whose `pretest` builds), so after a change of `src/` the validator judges the bundle of the last build. Run `npm run build -w @agentlane/claude-mod` first, or read a validator error against `plugin/hooks/register.js` as it is. The same day the validator refused a new function named `answer` that takes `$` ("the function handed $ "answer" is assigned to elsewhere"): the bundle has another binding of that name (a `const answer` in `tools.ts`). Renamed to `answerTurn`, it passed. Give a function that takes `$` a name no other module uses.
- 15 Dec 2026 (#22), terminal: an inline pane gets about a third of the window (13 rows at 40) and what is below is cut with no "more" row unless a Box scrolls. A state the person must see (a wait, an error) goes right under the title, not last.
- 15 Dec 2026 (#22): a running `Progress` (no `value`) is a spinner and its label on one row in the terminal; another surface may add its own "running" words beside the label when `valueText` is absent (`ProgressProps.valueText`). Where that would read as a second status, draw a line of text off the terminal.
- 15 Dec 2026 (#22): no `$` call opens an address; `Link` is the only way (OSC 8 in the terminal, an anchor on the desktop). Pair it with a Copy button (`$.ui.copy`): the desktop app on Windows was seen not to let text be selected.
