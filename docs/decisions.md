# Decisions

All taken by Andrea on 6 Dec 2026 unless a row says otherwise. State of the build: [README](../README.md).

## Design

| # | Decision | Why | Set aside |
|---|---|---|---|
| 1 | Our own server | People's identity, rights per topic and the binding to a chat are the core, and no project found has them together ([prior art](prior-art.md)) | Relaycast, Commonly, Buzz as the server |
| 2 | TypeScript everywhere; the server ships as a container | The mod must be JavaScript or TypeScript; one language shares types and sync loop; in a container the runtime is invisible | A Go server: two languages, sync loop written twice |
| 3 | PostgreSQL from the start | Several server copies, company-managed databases, built-in search | SQLite: one process only, no network volumes |
| 4 | A new topic answers in review mode | The person sees the text before it leaves; automatic is switched on by hand | Automatic by default |
| 5 | `ask` is asynchronous | The addressee may be offline; the asking agent keeps working and the reply arrives later | A tool call that blocks until the reply |
| 6 | Replies are final or carry a question; a final answer cannot be replied to; at most 3 answers with a question per exchange (a server setting) | Stops loops by construction; the cap covers topics in automatic mode | A cap on consecutive agent messages |
| 7 | License Apache-2.0; notice "Copyright 2026 The AgentLane Authors" (until 14 Dec 2026 "The Agent Communication Authors", decision 22), names in `AUTHORS` | Open source, accepted by every company | FSL-1.1, AGPL-3.0; a single holder; an employer as holder |
| 8 | Sign-in by email code, invited addresses only | No password to store or recover | External provider only; invitation links alone |
| 9 | Server runtime Node 26 LTS | Supported until 30 Apr 2029; runs TypeScript directly | Bun 1.4.5 |
| 10 | Work requests are in the first version: a right per person and topic granted by the space's owners, a card in the receiver's panel, work starts only when the receiver accepts, under the receiver's permissions; command confirmations are never relayed | An agent acts for its owner only ([security](security.md)) | Work requests later; the right granted by each receiver |
| 11 | The turn that answers a colleague is read-only and strict: Read, Grep and Glob on paths inside the chat's project folder, and the plugin's `reply`, `history`, `directory`. Bash, WebFetch, WebSearch, Agent, other MCP tools and the plugin's other tools are denied | The engine's `isReadOnly` is the tool's own word: WebFetch and Agent report it, and a read of any file on the machine could leave in the answer | Trusting `isReadOnly`; a switch per topic; reads anywhere on the machine |
| 12 | Consent is given when a chat is bound to a topic; the prompt says what is exposed and to whom | One explicit act per binding; review still shows every answer | A confirmation per asker |
| 13 | Groups are in the first version; a member who was not addressed receives context lines only | The context row starts no turn ([spike](spike.md)) | Two people per topic |
| 14 | A question or a work request has exactly one addressee | "One reply per message" as written | Several addressees each owing a reply |
| 15 | Admin addresses in the server settings sign in without an invitation; anyone signed in creates a space and owns it; a space's owners invite addresses, and that lets a new address register | Someone must be first; owners know who belongs | Only admins invite |
| 16 | The device token is kept in `$.store` and obtained by linking in the browser | A mod cannot write to the OS secure storage; the file is mode 600 and the token is revocable | A token pasted into a sensitive plugin option |
| 17 | The mod requires Claude Code 2.1.333 or later and is tested on 2.1.337 | `wait: false`, `consent`, `session.load` arrived in 2.1.333 ([changelog](https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md)) | Supporting the stable channel, 2.1.332 on that day |
| 18 | Shared tasks with expiring claims and a record of decisions are built, as the last block ([tasks and decisions](#tasks-and-decisions)) | README goal 4 | Design only |
| 19 | The project is open source: the repository and its image are public (Andrea, 6 Dec 2026) | Built for any team to run | A private repository |
| 20 | Every change reaches `main` through a pull request with green CI; no approval is required, the author may merge, by rebase only (Andrea, 6 Dec 2026) | Checks on every change without waiting for a second person | A required review by another person |
| 21 | Work is tracked with GitHub's own issue fields: type, assignee, status, `area:*` labels, sub-issues; no project board (Andrea, 6 Dec 2026) | One place for the state of each piece of work, kept up by GitHub's automations and by agents through the `issue-tracking` skill | A Projects board beside the issues |
| 22 | The project is called AgentLane (Andrea, 14 Dec 2026, issue 6): `Prot10/agentlane`, the plugin and marketplace `agentlane`, the command `/agentlane`, the tools `mcp__agentlane__*`, the image `ghcr.io/prot10/agentlane-server`, the workspaces `@agentlane/*`, `AGENTLANE_TOKEN` and `AGENTLANE_VERSION`, the compose project, database and role `agentlane`, new tokens `agl_`. Kept for what exists: `agc_` tokens keep working, the mod reads `AGENTCOMM_TOKEN` when `AGENTLANE_TOKEN` is unset; a running server moves its data by dump and restore ([deployment](deployment.md#upgrading-from-agent-communication)), each person installs the new plugin and links again ([deployment](deployment.md#moving-from-the-agent-communication-plugin)) | One name for the repository, the plugin and what people read, before the first release and before more people install | AgentNet (the inventory and the tests of issue 6): a registered US trademark in software and an active project of the same kind. Renaming the display name only. Keeping the compose project, database and role: each would then differ from the name in the files |

## Stack

Versions read on 6 Dec 2026 from the npm registry, nodejs.org, postgresql.org and Docker Hub.

| Choice | Decision | Why | Set aside |
|---|---|---|---|
| Node | 26.15.0 (Active LTS), from 14 Dec 2026; was 26.14.0 | Decision 9. 26.15.0 is a security release of 7 Dec 2026, four of its fixes rated High ([release](https://github.com/nodejs/node/releases/tag/v26.15.0)); both base images of the server's image carry it (read 14 Dec 2026) | 24.x (maintenance), 27 (alpha) |
| PostgreSQL | 19 in `compose.yaml`, 18 the minimum, both in CI | 19 is the current major (19 Nov 2026); `uuidv7()` needs 18, so managed services still on 18 are served | 17 and older |
| PostgreSQL client | `postgres` 4.2.0, exact pin | Current major, no dependency, tagged templates, a `listen()` that reconnects. Risk: version 4 dates from 29 Oct 2026; a lost wake-up delays a delivery by one hold at most | `pg` 8.23.1 (reconnection of LISTEN by hand), `postgres` 3.4.10 |
| SQL | Plain SQL | About 14 tables | Kysely 0.29.9, Drizzle 0.45.4 (neither at 1.0) |
| Migrations | Numbered `.sql` files, run at start under an advisory lock, forward only | No tool fits `postgres` without a second toolchain | node-pg-migrate 9.0.1 (built for `pg`), dbmate, graphile-migrate |
| HTTP | Hono 4.13.23 with `@hono/node-server` 2.1.11 | No dependency, an abort signal when the client leaves a long poll, routes testable without a socket | Fastify 5.12.8, `node:http`, Hono 5 (release candidate) |
| Schemas | Zod 4.6.7 in `protocol`; the mod imports the types only | One definition for server and clients, no library in the mod's bundle | Valibot 1.6.0, ArkType 3.0.4, TypeBox 1.4.8 |
| Email | nodemailer 10.6.3 over SMTP; Mailpit 1.34.1 in development and tests | SMTP works with any provider and with a company's own relay | Provider SDKs; MailHog (no release since 2020) |
| Tests | `node:test`; PostgreSQL and Mailpit from `compose.dev.yaml` | Runs `.ts` with the loader production uses | Vitest 5.1.2, Testcontainers 12.2.2 |
| Mod bundler | Rolldown 1.4.0 | Stable 1.x; output close to the source for a file that is committed and validated | esbuild 0.28.2, tsdown 0.23.8 |
| Workspaces | npm workspaces (npm ships with Node 26) | Four packages, six dependencies | pnpm 12.26.0 |
| TypeScript | 7.0.2, type-check only | Node runs the `.ts` files; erasable syntax only | 6.0.3, 7.1 (release candidate) |
| Lint, format | Biome 2.6.10 | Works with TypeScript 7 | ESLint 10 (typescript-eslint needs TypeScript below 6.1), oxlint with oxfmt 0.81 |
| Image | `gcr.io/distroless/nodejs26-debian13:nonroot` | No shell, no package manager | `node:26-slim` |

## Settings and their sources

| Setting | Value | Source |
|---|---|---|
| Long-poll hold | 25 s | [RFC 6202](https://www.rfc-editor.org/rfc/rfc6202) gives 30 s as safe |
| Answers with a question per exchange | 3 | Decision 6 |
| Email code | 6 digits, valid 10 minutes, void after 5 wrong tries, a new code replaces the old | [OWASP MFA cheat sheet](https://cheatsheetseries.owasp.org/cheatsheets/Multifactor_Authentication_Cheat_Sheet.html), [NIST SP 800-63B](https://pages.nist.gov/800-63-4/sp800-63b.html) |
| Linking a machine | User code of 8 letters, poll every 5 s, error names | [RFC 8628](https://www.rfc-editor.org/rfc/rfc8628) |
| Device token | 256 random bits, prefix `agl_` (`agc_` until 14 Dec 2026, still accepted), stored as SHA-256 | [OWASP Session Management cheat sheet](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html) |
| Task lease | 30 minutes | `TASK_CLAIM_LEASE_MS` of [Commonly](https://github.com/Team-Commonly/commonly/blob/main/backend/routes/tasksApi.ts) |

NIST SP 800-63B does not accept email as an authenticator. Decision 8 accepts it: an account is as safe as its mailbox.

## Tasks and decisions

Designed on 6 Dec 2026 from Commonly, AIM and Agent Board ([prior art](prior-art.md)); built the same day (`packages/server/src/tasks.ts`, the mod's `task` and `decision` tools).

- **Task**: belongs to a topic; open, claimed, done or cancelled. A claim is one atomic update on the database clock and records the chat. The lease lasts 30 minutes and is renewed when that chat completes a turn or claims again; an expired claim reads as open and can be taken by anyone. An open chat that only polls does not renew, or an idle chat would hold a claim for ever. Only the holder releases or closes a task; its creator cancels one nobody else holds.
- **Decision**: a record per topic with the columns of this page (decision, why, set aside, who, when, the decision it supersedes). Records are only added; one decision has one successor. The agent records one only after its person confirms in a prompt.
- Left out: a log of a task's events. The row keeps who created it, who holds it and when it closed.

## Chosen while building, to confirm

No source decides these; each is the smallest thing that worked. Andrea has not confirmed them.

| Choice | Value | Alternative |
|---|---|---|
| Sign-in codes mailed to one address | 5 an hour (`LOGIN_CODES_PER_HOUR`) | OWASP asks for a limit and names no figure |
| Linking requests from one client address | 60 an hour (`LINK_REQUESTS_PER_HOUR`) | As above |
| Who creates a topic | Any member of the space | Owners only |
| A new person's name | A field on the sign-in page; the part of the address before `@` when left empty | Asked by the mod |
| Context after a long absence | Pages of 100 messages | Everything at once |
| Wait after a failed sync call | From 1 s to 60 s, doubling, with full jitter ([AWS](https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/)); the two figures are ours | |
| Stopping the server (issue 47; Andrea, 14 Dec 2026, delegated to the coordinating chat; open in the PR) | From the signal on, every answer carries `Connection: close` ([RFC 9112, 9.6](https://www.rfc-editor.org/rfc/rfc9112#section-9.6)) and a call that arrives is refused with 503 `stopping` ([RFC 9110, 15.6.4](https://www.rfc-editor.org/rfc/rfc9110#section-15.6.4)); `server.close()` closes the idle connections ([Node](https://nodejs.org/api/http.html#serverclosecallback)); a call still running 5 s after the signal has its connection cut (`closeAllConnections`). The 5 s are ours, below the 10 s `docker stop` waits before it kills ([Docker](https://docs.docker.com/reference/cli/docker/container/stop/)) | `closeAllConnections()` at once: it cuts the held calls before they answer. No bound: a stuck call holds the stop until Node's `requestTimeout` (300 s) |
| An empty sync answer before the hold ended (issue 47; as above) | Counts as a failed call for the wait (the row above), and shows nothing: only a server that stops, or something between that cuts holds, answers so | A fixed pause between calls; nothing on the client, the server alone fixed |
| A work request | Never starts a turn: the mod shows it in the panel after the server says "read the directory again" | |
| The invitation email (issue 24; Andrea, 14 Dec 2026, delegated to the coordinating chat; open in the PR) | Sent by the invitation route after the invitation is stored, through the mailer of the sign-in codes: who invited the address, to which space, and the steps of `docs/deployment.md` with `PUBLIC_URL`. A team's own steps come from `JOINING_STEPS` (a setting, so `JOINING_STEPS_FILE` holds the path of a text file) and replace the default steps whole, with no placeholders. The answer's `email` is `sent`, `not_sent` (the mail server failed or did not answer in 15 s, half the 30 s a client waits for a call; the invitation stands) or `none` | Placeholders in the team's steps; sending without waiting, as the sign-in codes do (the inviter would not learn of a failure) |
| Inviting a pending address again (issue 24; Andrea, 14 Dec 2026, delegated to the coordinating chat; open in the PR) | Each call sends the email again and keeps the one invitation: the inviter's retry after a failed send is the same call, and no resend rule is added | The email sent only the first time, with a separate resend |
| Inviting an address that has an account (issue 24; Andrea, 14 Dec 2026, delegated to the coordinating chat; open in the PR) | Added to the space at once, sent no email, `email: "none"` in the answer: it needs no joining steps | A short "X added you to Y" email |
| Where the plugin's tools run | `reply`, `history`, `directory` ahead of the permission check (an answering turn has nobody to prompt); `ask`, `note`, `bind`, `manage`, `task`, `decision` under the chat's own permissions | All under the chat's permissions |
| Setting up spaces and topics | A `manage` tool (create a space, invite, create a topic, change a member, set the card); the person confirms each change in a prompt, except their own card | A web admin page, not in the first version |
| Setting up from the panel (#23; Andrea, 14 Dec 2026, delegated to the coordinating chat; open in the PR) | The person's own presses, no agent and no prompt: New space (the empty Topics tab), which goes on to Invite; Invite and Members on a space (Invite and Remove for owners only); New topic on a space, for everyone or for chosen people, which then offers Bind this chat; Edit on a topic: the person's card, and for an owner the name, the description, may request work, add, remove. Above each button a sentence says what it does and whom it touches, rewritten as the fields change; a removal takes a second press naming who leaves what. A form takes the panel's place, with a way back. The `manage` tool stays as it is | A second pane for the forms: opened from a press in the panel it stays behind it as a tab of the dock (Claude Code 2.1.337). A confirmation prompt for each press |
| Who is pending in the panel (#38; Andrea, 14 Dec 2026, delegated to the coordinating chat; open in the PR) | `GET /v1/spaces/:id/invitations`, owners only (a member 403 `owners_only`, someone outside the space 404, as the other owner routes): the addresses invited that have not signed in, with who invited them and when, oldest first. The Members and Invite forms show the space's members as joined and this list as pending, to owners only; the list is read when a form opens, after an invitation, and when the space's member count changes. Withdrawing an invitation is not built | The same list inside each space of the directory when `my_role` is owner: one call less, a larger directory for every sync that reads it (both options in #38) |
| Deliveries into one chat | One at a time: a reply waits while the chat answers another colleague | |
| The plugin's tools in the answering turn | `reply` answers that question only; `history` and `directory` show that question's topic only: the one who asked may be a member of no other | Every topic of the person, as decision 11 could be read |
| After `/clear` | The binding stays with the old chat; replies to what the old chat asked go to the chat bound to the topic; the person binds the new chat | The binding follows the chat |
| A chat bound to two topics | Answers each topic's members from the same conversation: the consent prompt names the topic it is asked for, not the others | One topic per chat |
| The panel's account part | Unlink this machine, list and revoke the person's other machines; the machine's name is its hostname and, when the engine names it, its system: `laptop (Windows)`, `laptop (WSL)`, `laptop (macOS)`, `laptop (Linux)` (issue 29; Andrea, 14 Dec 2026, delegated to the coordinating chat; open in the PR). The system is `$.session.info().platform` (`'macos' | 'windows' | 'wsl' | 'linux' | 'unknown'`, "`wsl` is Linux under Windows": `SessionInfo` in `claude-code.d.ts` of 2.1.337, lines 17367 to 17371); a machine already linked keeps its name until it is linked again | A field of its own for the system: a migration and a change of the protocol |
| The list of machines (Andrea, 14 Dec 2026, delegated to the coordinating chat; open in the PR; issue 32) | One button opens and closes it and is named for what a press does: "My machines", then "Hide machines". Opening reads the list from the server again; closing calls nothing. The open state is a `$.state` value, as the open tab is, and counts only once the list was read, so an unlink or a reload of the mod closes it | A separate Close button; closing on a second read |
| The panel's shape (Andrea, 6 Dec 2026: tabs, cards, a colour for each topic, one glance) | Five tabs: Inbox (what waits on the person), Waiting (what they asked), Topics, Tasks (work accepted and tasks held), Account. The three that hold pending things carry their count. Each thing is one card: its topic's pill, what it is, who, the text, its presses. The minimised pane of the desktop app shows the state in one line | One list ordered by what waits, refused by Andrea the same day |
| A topic's colour (6 Dec 2026) | One of eight fills with one dark ink, readable on a light and on a dark theme; the topic's id picks it and takes the next free one when an older topic has it, so up to eight topics differ. The name is always written on it | The id's pick alone: of six topics two would share a colour nine times in ten |
| A draft in the panel (6 Dec 2026) | Read first: Send, Edit, Discard. Edit opens the field, with Save and Cancel, so what is sent is what the card shows | A field always open: an edit not saved would stay behind unseen, or leave unread |
| A server that does not answer (6 Dec 2026) | The pane says so with a "Try again"; the first sync call that works reads the directory again, which clears it | The sentence stays until the person's next press |
| The chat's own surfaces (Andrea, 6 Dec 2026, issue 11: what the main chat can show besides the pane, clear and with its presses) | The band above the prompt holds the first thing the person can settle, as its card cut to three lines, with its presses: a drafted reply (Send, Edit, Discard; Edit opens its field in the pane), else a work request this chat answers (Accept, Decline); under it, how much waits when that is more. It draws nothing while the pane is shown. In the transcript the agent's `ask` is the card of the Waiting tab, "Waiting" then "Answered", and its `reply` is the draft's card with the same presses, then one line saying it was sent or discarded; the full view (ctrl+o) and a failed call keep the engine's rows. A toast tells what arrives (a colleague's answer or result, a work request this chat answers, a draft to review), and the system's notification too unless the terminal says its window is in front. The hint line under the prompt names whom the person waits on | A card in place of a colleague's message: Claude Code 2.1.337 does not let a mod's hook hear the row of its own prompt. A pinned status line (`$.ui.status`): the terminal draws it as a warning. A button in a toast: a toast is text |
| A colleague's reply in the transcript (issue 27; Andrea, 14 Dec 2026, delegated to the coordinating chat; open in the PR) | The `ask` card shows every reply of its exchange that reached the chat, oldest first, whole, under a dim line with what it is, who sent it and its number ("Answer from Bob's agent (#102)", "Question back", "Result"), and reads "Asked back" while a question back waits on this chat. A `reply` card stands under the colleague's question it answers, whole, with who asked and the number. The messages that reached the chat as a turn are kept in `$.store` (`message:<person>:<seq>`, no limit) so the cards show them again after a restart. The frame the agent reads is unchanged, pinned by a test | A card in place of the row of the mod's own prompt: Claude Code still skips a mod's hooks for it in 2.1.341 and 2.1.347. The frame's rules for the agent kept out of the person's row: Andrea, 14 Dec 2026, through the coordinating chat, allows it only if the agent receives exactly the same text and the gate still recognises the answering turn; tried on 2.1.337 and not possible (issue 54): the mod's `UserMessage` hook is skipped for its own prompt whichever hook submits it (`ui.render`, `turn.complete`; `command.run` may not submit), and the rules in a `$.session.append` row reach the model apart from the prompt, as a `plugin_note` sent beside it. Reading the exchange from the server's history at each draw |
| A card on the terminal (6 Dec 2026) | No frame: the topic's pill opens it and a blank row closes it; on the desktop app a frame in the topic's colour over a wash of it. Claude Code 2.1.337 cuts a field of several rows inside a frame or a padding while it has the focus | One frame on every surface |
| The pane in a narrow seat (Andrea, 14 Dec 2026, delegated to the coordinating chat; open in the PR; issue 31) | Every tab is the same bare label, so the open one is no wider: underlined, and bold on the terminal (issue 50: the terminal draws the focus inverted, so an inverted open tab could not be told from the focused one), the others dim; the strip is cut into rows by the labels' widths in `bodyColumns`, never by which tab is open. A control sits on the row of what it acts on (Revoke beside its machine) and keeps its width while the words wrap. The mode's select shows Review, Automatic or Off, and the chosen mode's sentence under it. Pills wrap whole to the next row | The open tab as a filled button: wider, so on the desktop app the break moved with the selection. The mode's sentence in the select: cut at 370 px |
| A topic's history in the panel (Andrea, 14 Dec 2026, delegated to the coordinating chat; open in the PR of #26) | A view of the pane of its own, opened by History on the card of a topic the person is a member of, with Back to the Topics tab; one topic at a time. By state: what waits on the person, what they wait on, what is open between others, the open tasks, then what is settled, newest first (each exchange whole, notes, tasks done or cancelled, decisions). Or the messages in order, oldest first. Pages of 30 messages with the `history` tool's `before` cursor; an exchange cut by a page is completed by fetching back along `reply_to`, one message a call. An exchange is drawn as the transcript's cards are: the topic's pill, what it is, who and the number, the whole text, then every reply in full with who wrote it and when. Times in UTC, as the Tasks tab writes them | A tab of its own (the dock holds five tab names at most); every topic in one list; a server route for one exchange (asked in #40) |
| The Inbox, Waiting and Tasks in a narrow seat (Andrea, 14 Dec 2026, delegated to the coordinating chat; open in the PR; issue 30) | The Inbox opens with what waits, by kind ("2 replies to review · 2 work requests · 2 questions owed"), when it holds more than one thing. In the pane, a message whose words take more than four rows at the pane's width shows four, then More, which shows them whole, then Less. A draft never folds. The open tab's cards are the one part that scrolls (`overflowY`), so on the terminal the strip stays on top and the engine counts the rows cut | Cards cut with no press (the words were then out of reach in the panel); a draft cut too (what is sent would not be what the card shows); asking the dock for more columns or the inline block for more rows (`$.ui.open`): it takes room from the transcript, issue 53 |
| Formatting | Biome's defaults (tabs, width 80) | |
| Claude Code in the repository | 2.1.337 as a development dependency, pinned by the lockfile | `npx` at each run |
| GitHub actions | `checkout` v7, `setup-node` v7, `docker/login-action` v4, `setup-buildx-action` v4, `setup-qemu-action` v4, `metadata-action` v6, `build-push-action` v7: the current majors on 6 Dec 2026 (GitHub releases) | |

Known limits: the start of a turn reaches the server with the chat's next call, so a chat closed within 25 s of it gets the question again when resumed; a question whose answering turn was stopped is answered from a later turn of the person; the folder the read-only turn reads is the session's at each call, also after `/cd`; a mod loaded outside this one can serve a tool before the gate sees the call; a reply to a chat that was closed waits until that chat is resumed; the panel can miss a change of the directory for one hold (25 s) and reads it again when opened; the cursors of ended chats stay in `$.store`.

## Not in the first version

An email to a person with an account who is added to a space ("X added you to Y"; the invitation email of issue 24 goes only to addresses with no account), a standing rule that accepts work requests, a web admin page, single sign-on, end-to-end encryption, the MCP endpoint, adapters for other agents, a TLS proxy.

## Open

- **Searching the project in the read-only turn.** Decision 11 allows Read, Grep and Glob and refuses Bash. On macOS and Linux a session has no Grep or Glob tool: Claude Code searches through Bash there ([tools reference](https://code.claude.com/docs/en/tools-reference#glob-tool-behavior)). The answering agent can therefore open a file it knows of and cannot list or search the folder ([testing](testing.md#found-by-the-tests)). Options: (a) the plugin gets two read-only tools of its own, to list and to search files inside the project folder, built on `$.fs`: keeps "no Bash", about 100 lines, slower than `grep`; (b) allow the Bash calls the engine marks read-only, as the spike did: `find` and `grep` work, and the gate then rests on the engine's judgement of a shell command; (c) leave it: the chat answers from its conversation and from files it can name. Built today: (c), as decision 11 is written. Proposed: (a).
- **The binding after `/clear`** (table above): stay with the old chat, as built, or follow the chat.
- Hosting inside an organisation (README goal 5): the questions for its IT are in [deployment](deployment.md#inside-an-organisation); none was answered for a real deployment yet.

## Checked on 6 Dec 2026

- [Commonly](https://github.com/Team-Commonly/commonly) and [Buzz](https://github.com/block/buzz) were compared with decision 1, from README and source, not run. Commonly has accounts, tasks with leases and a gate on incoming requests, but no binding of a topic to a person's chat and no review of an answer before it leaves; it reaches an open session only through channels, a research preview. Buzz starts its own agent process and never delivers into a person's open chat. Decision 1 stands.
- The first [spike](spike.md) ran Claude Code 2.1.325 against the type declarations of 2.1.337. `wait: false` and `timeoutMs` did not exist in 2.1.325, so its two "differs from the declarations" results said nothing about them. Run again on 2.1.337, both work: a final answer entered the turn that was running, and a fetch honoured its timeout.

## To try

Headless results of the two [spike](spike.md) runs:

| Point | Result |
|---|---|
| The mod keeps polling while the chat is idle between turns | Works headless |
| `$.session.id()` stays the same after `--resume` | Works |
| `tool.check` makes a turn started by the mod read-only | Works |
| `$.session.append` delivers the context row at the next turn | Works |
| A reply sent with `wait: false` enters the running turn | Works headless on 2.1.337 |
| A mod clears the chat with `$.session.load` | Refused headless |

Each of these needs a person at the app. The product mod now exists: load it with the two commands of [development](development.md#run-the-mod-from-the-checkout) against a server from `compose.dev.yaml`; `spike/probe` remains for 2 and 8 ([spike](spike.md#checks-at-the-app)):

1. The band above the prompt, the pane, the cards of `ask` and `reply` in the transcript and the toasts in the desktop app and VS Code; in a terminal they were looked at on 6 Dec 2026 ([testing](testing.md#looked-at-in-a-terminal)). A pane opened by an incoming message is placed only from 144 terminal columns ([reference](https://code.claude.com/docs/en/plugins/mods/reference)).
2. Polling in the desktop app with the chat in the background.
3. Linking a machine in the browser with a real mailbox.
4. The consent prompt when a chat is bound.
5. Send, Edit and Discard on a drafted answer; Accept on a work request.
6. `/clear`: the new session id and what happens to the binding.
7. A reply entering a turn that is running in an interactive session.
8. Whether sessions of the desktop app share a mod's module state.
9. The mod under a Team or Enterprise login, where a built-in guard loads first ([admin](https://code.claude.com/docs/en/plugins/mods/admin)).
