# Testing

Results of 6 Dec 2026 on macOS (Apple silicon), Node 26.14.0, Claude Code 2.1.337, Docker Engine 28.3.2. Commands: [development](development.md).

## Levels and results

| Level | Command | Covers | Result |
|---|---|---|---|
| Unit and server | `npm test`, `npm run test:pg18` | Exchange rules, sign-in and linking with the code read from Mailpit, spaces and rights, every message rule, sync (two chats, rebinding, a lost `LISTEN` connection, two server copies), tasks and decisions, the API client, the sync loop, the frames | 63 pass on PostgreSQL 19 and on 18 |
| Mod, no session | `npm run test:mod` | `claude plugin validate`; with `claude plugin test`: the gate (allowed and refused calls, subagents, a failing hook refuses), the tools, delivery, the panel's states as the terminal's and the desktop app's tables take them (the five tabs with the demo's data, the tab strip at 39 and 40 columns with each tab open, the mode's short names, Revoke on its machine's line, a topic's colour from tab to tab, the minimised pane, the empty tabs, the link flow and the name a machine is linked under, with its system, a server that does not answer) and its presses (the tabs, Send, Edit, Save, Cancel, Discard, Accept, Decline, mode, Bind, Unbind, Link, Unlink, My machines and Hide machines, Try again); the chat's own surfaces: the band's first card and its presses, the cards of `ask` and `reply` in the transcript, the toasts and the system's notification, the hint line | Validation passes; 30 pass |
| Container | `npm run test:container` | The image, `compose.yaml` with PostgreSQL 19, the health check, the unprivileged user, a sign-in by mailed code, a question and its answer through the API | 2 pass |
| End to end | `npm run test:e2e` | Two headless Claude Code sessions with the mod: Alice's agent asks with `ask`; Bob's bound chat answers in its read-only turn; the answer starts a turn in Alice's chat | 1 pass, 5 model turns, 0.52 USD a run |

The end-to-end run, from the sessions' own output: Alice's agent called `ask` once ("their chat is open and will read it now"); Bob's chat called `reply` and nothing else in the answering turn; Alice's chat then told her "Bob's agent says the payments service listens on port 8443". Bob's chat was bound through the API and his topic set to automatic, because the consent prompt and the review of a draft need a person.

## Found by the tests

- **A session on macOS or Linux has no Grep or Glob tool.** Claude Code leaves them out there and searches through Bash ([tools reference](https://code.claude.com/docs/en/tools-reference#glob-tool-behavior)); they come back only when the session is started with them in `--tools` or `--allowedTools`. Decision 11 allows Read, Grep and Glob and refuses Bash, so the turn that answers a colleague can open a file it knows of and cannot list or search the project. In the first end-to-end run Bob's agent tried Grep (no such tool), then Bash (refused), and answered "I don't know". Open question in [decisions](decisions.md#open).
- The pane was not drawn again after Unlink (fixed).
- The test kit does not show a test the options a mod passes to `$.prompt.submit` (`wait: false`, `consent`): those are covered by the [spike](spike.md) (`wait: false`, headless) and by the checks at the app.

## Looked at in a terminal

On 6 Dec 2026 the band and the pane were looked at in an interactive session of Claude Code 2.1.337 inside tmux (`tmux capture-pane`), against a stand-in server with fixed data in the shape of the demo (three spaces, six topics, five colleagues): docked at 39 columns in a 110-column window and inline in a 64-column one. Seen: not linked, the link flow, a server that does not answer and its recovery, and the five tabs, full and empty. Tab and Enter opened each tab and pressed Edit and Save; a draft was edited and saved.

Found there, and by no test: a field of several rows inside a frame or a padding shows one cut line while it has the focus, though it keeps what is typed. The cards therefore have no frame on the terminal and one only on the desktop app. In the dock the fifth tab wraps to a second row when three tabs carry a count.

The chat's own surfaces were looked at the same day, at 120 columns, in a session that answered a stand-in colleague with real turns: the band with a work request and with a draft, its buttons reached with ctrl+x tab, Tab and Enter (Edit opened the pane on the draft's field, Send sent it), the band gone while the pane was shown and back when it closed, docked and inline; the `reply` call as the draft's card and then "Reply to message #41 sent."; the `ask` call as a card reading "Waiting", then "Answered" once the stand-in answered; the two toasts; "Agent Communication: waiting on Bea" at the end of the hint line.

Found there, and by no test: Claude Code 2.1.337 never raises a mod's `ui.render` hook for the row of a prompt that mod submitted (the debug log says "skipped: re-entry"), so a colleague's message stays the frame the agent reads. The rows of the transcript were drawn again at a resize of the terminal; whether a row already printed follows a press made in the band was not looked at, since each capture was taken after a resize. A button in the transcript takes no key: on a terminal the band is where the person presses. `$.ui.status` is drawn in the warning colour behind a warning sign.

On 14 Dec 2026 (issue 31) the pane was looked at again in Claude Code 2.1.337 inside tmux, against the server of the checkout with seeded data (two spaces, four topics, two colleagues; three tabs with a count; a second machine), before and after the change: docked at 39 columns in a 110-column window and inline in a 40-column one. Each tab was opened with Tab and Enter, My machines and Revoke were pressed. Before, as reported on the desktop app: Unbind above the mode's select, the select cut on the desktop, Revoke on a row of its own; inline, a topic's pill and "This chat answers" on two rows. After: the strip breaks at the same place whichever tab is open (Account alone on the second row at 39 and 40 columns), Unbind and the mode on one row with the mode's sentence under them, Revoke beside its machine, the pill and its state on one row inline. Revoke removed the machine on the server. On the terminal the open tab never changed the strip's width (an inverted name is as wide); the move with the selection is the desktop app's filled button.

On 14 Dec 2026 the Account tab's list of machines (issue 32) was tried in Claude Code 2.1.337 inside tmux, against the server from the checkout with a person linked on two machines, then three: docked at 39 columns in a 110-column window and inline in a 60-column one, and again after the rebase on issue 31's rows, inline in a 40-column one. "My machines" opened the list and became "Hide machines"; a press on it closed the list with no call to the server (none in the debug log); opening again read the list again and showed a machine linked in between; Revoke left the list open. With the server stopped, closing still worked, and opening said the call failed and left the list closed. Found there, and by no test: a server stopped while a mod is connected never exits, and the sync loop spins against it (issue 47).

On 14 Dec 2026 a machine was linked for real (issue 29): the server of the checkout on PostgreSQL 19 and Mailpit, Claude Code 2.1.337 with the checkout's plugin in tmux, a stand-in `hostname` that printed `laptop` (the real one is personal). The grant, the approval page, the sign-in email and `/v1/me` all said `laptop (macOS)`; under My machines, docked at 39 columns in a 110-column window and inline in a 50-column one, it read "laptop (macOS), this machine, last seen 2026-12-14", beside a second device linked through the routes as `laptop (WSL)`. The Link press waits for the approval, which takes minutes, so the engine said "ui.press hook skipped: ran past its 10s budget"; the link went on and finished. Again after the rebase on the list of machines that opens and closes (issue 32) and Revoke on its machine's line (issue 31): unlinked, linked again, the same name on the grant, the page and the email; with the list open ("Hide machines"), docked and inline in a 50-column window, "laptop (WSL), last seen never" with Revoke on its line and "laptop (macOS), this machine, last seen 2026-12-14".

On 14 Dec 2026 the Topics tab's spaces (#33) were looked at in Claude Code 2.1.337 inside tmux, against a server from the checkout with four people linked through the real sign-in flow. Ada owns a space with two topics and is a member of an empty one; Cleo owns the empty one and is a member of the other, and is in only one of its topics; Dan is in the empty one alone. Ada, Cleo and Dan were each seen docked at 39 columns in a 110-column window, and Ada also inline in a 50-column one. Each space showed its name, "Your role: owner" or "member", its owners and members with the person marked "(you)", then its topics, each naming its members, or "No topic in this space yet." Names wrap by words in the dock. On the terminal a section is set apart from the next by one blank row, the same as between two cards, and by its bold name.

Also on 14 Dec 2026 the forms of #23 were used the same way, against a server from the checkout on an empty database, by one person with no agent: from the empty Topics tab, New space, then Invite for two addresses, which signed in through the real flow (the codes read from the mail catcher) and joined; New topic for chosen people, then Bind this chat through its consent prompt; Edit: the person's card, a rename, may request work, add a member, remove one (second press); Members: remove a person from the space (second press). After each press the server's directory said the same as the form. Docked at 39 columns in a 110-column window, and inline in a 60-column one. Found there, and by no test: a second pane opened from a press inside the panel stays behind it as a tab of the dock (Claude Code 2.1.337 raises a pane only over an empty prompt), so a form takes the panel's place. Once in the terminal the agent's `manage` `create_space` showed its prompt at the first call; "did not confirm" came only after Cancel. The captures are in the pull request.

On 14 Dec 2026 (issue 27) two real chats of Claude Code 2.1.337 in tmux, Alice's and Bob's, each in a folder of its own with `--plugin-dir` and a token of its own in `AGENTCOMM_TOKEN`, talked through a server run from the checkout. Seen in the transcripts (`tmux capture-pane`): Alice's `ask` card with Bob's agent's answer under it, whole, with "Answer from Bob's agent (#2)"; a question asked back, "Question back from Bob's agent (#6)", in the `ask` card and above Alice's `reply` card; a work request accepted with ctrl+x tab and Enter in Bob's band, done by his agent, and its result under Alice's "Work you asked for" card; Bob's `reply` card under Alice's question and under the accepted work request, before and after "Reply to message #… sent."; the same cards drawn again after `--resume`. Every answering turn followed its frame: the read-only turn ended with `reply` and the `to_message` it named.

Found there, and by no test: an accepted work request reaches the chat through the panel, not the sync loop, so it was not kept and its `reply` card lost it once sent; the turn its frame starts now keeps it. Also found: after a question back, the asker's final answer closes the exchange, so the colleague who asked back can only bring the answer in a new question (Bob's agent did so, as message #8): issue 51.

The same day, after the panel changes of issues 23, 29, 31, 32 and 33, a shorter run in two fresh chats showed the same: Bob's agent's answer whole in Alice's `ask` card, and his result of an accepted work request under her "Work you asked for" card, with the request above his `reply` card.

## Review

A second agent read the gate, the delivery and the server's rules without the author's notes (6 Dec 2026). Fixed after it, each with a test unless marked:

- A prompt Claude Code dropped (after a Stop, by a hook) was reported as delivered, so a reply could be lost. Now it is not reported, and the server sends the message again.
- The wait for an answering turn ended at any turn's end, so a reply could enter the turn that answers another colleague. It now ends with that turn only (no test of its own: the kit does not show a prompt entering a running turn).
- The gate stood only at `tool.check`; a tool another mod serves ahead of the permission check ran in an answering turn. The gate now stands at `tool.call` too. A mod loaded outside this one can still answer first.
- In an answering turn `reply`, `history` and `directory` reached every topic of the person. They now serve the question's topic only, and `reply` that question only.
- A message number quoted in someone's text was reported as delivered.
- A work request could be cancelled and completed at once (the test fails without the fix).
- An answering turn renewed the chat's claims on tasks; a failure outside the gate made the person's own turn read-only; a failed directory read appended the same context row again; a loop could die unnoticed or start twice (no tests).
- `/clear` was recognised by the wrong field of `session.load`; corrected from the declarations, not tried.

Left as they are, and listed in [decisions](decisions.md#chosen-while-building-to-confirm) as known limits: the start of a turn reaches the server with the next call, up to 25 s later; the readable folder is the session's folder at each call, also after `/cd`; a question whose answering turn was stopped is answered from a later turn of the person. Not looked into: tools the API runs itself and Code Mode pass no `tool.check`, by the declarations.

## How the checks ran on 6 Dec 2026

The Mac's DNS servers did not answer that day. The base images were fetched from the registries by hand and loaded, and the image was built from `packages/server/Dockerfile` without its `# syntax` line and its two digests; the headless sessions reached the model through a local forwarding proxy. The Dockerfile as committed, with the digests, was therefore not built.

## Not tried

- CI (`.github/workflows/ci.yml`) and the release workflow: the repository was not pushed.
- `scripts/fetch-mod-types.sh` as a script. The file it names (tag `v2.1.337`) was fetched by hand, and `npm run check` passes on it.
- The pane, the band, the transcript cards and the toasts in the desktop app and in VS Code, the consent prompt, a press with the mouse (a button in the transcript is pressed by nothing else): an agent cannot look at Claude's own window, so what the desktop app draws is known from the declarations and from the test kit's desktop table, not from the screen. `claude plugin test` fires the presses on the mod's own tree, not on a screen.
- The pane at about 370 px in the desktop app (issue 31): whether the tabs keep one row or break at the same place whichever is open, the underline of the open tab, Unbind beside the mode's select, the select's label whole, Revoke beside its machine. `bodyColumns` there counts cells of the code font while the tabs are in the app's own font, so each row of the strip may still wrap. Windows, WSL and VS Code were not tried either.
- The cards of issue 27 (a colleague's reply whole in the `ask` card, a colleague's question above the `reply` card) in the desktop app: looked at in a terminal only.
- Linking a machine with a real mailbox and a real browser.
- "My machines" and "Hide machines" in the desktop app's pane (about 370 px wide), on Windows and in WSL: what a press draws there is known from the test kit's tree only.
- The system in a machine's name on a real machine: the tests give the engine's `platform` themselves. Windows and WSL on one computer, both linked to one account, reading apart under My machines, is a check for a person (issue 29).
- Installing the plugin from the marketplace.
- The frame of a question was not measured as planned (10 headless runs per wording, counting answers, refusals and refused calls): one wording was used, and it worked in the two end-to-end runs.
- A work request between two real sessions (accepting needs a press), an answer with a question, context for a third member: covered by the server and mod tests, not end to end.
- A task claim that expires between two real sessions: server tests only.
- The server behind a proxy, on Linux, on amd64, or against a PostgreSQL other than the one of `compose.yaml`.
- `/clear`, a resumed chat and a second machine of the same person with the product mod.
- The Topics tab's spaces in the desktop app's pane docked at the side (about 370 px) and inline: only the terminal was looked at.
- A person in no space on a real server ("You are in no space yet."): only the mod test covers it.
- The forms of #23 in the desktop app's pane (about 370 px), docked and inline, with the mouse; on Windows and WSL. The agent's `manage` prompt "did not confirm" at the first call, in the desktop app (#23).
- Addresses invited before the panel's session, or by the agent, as pending: no route lists them (#38).

The checks that need a person at the app are listed in [decisions](decisions.md#to-try).
