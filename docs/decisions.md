# Decisions

All dated 6 Dec 2026. Nothing is built; the [spike](spike.md) tried the mod calls headless.

## Decided

| # | Decision | Why | Set aside |
|---|---|---|---|
| 1 | Our own server | People's identity, rights per topic and the binding to a chat are the core, and the closest project (Relaycast) lacks them | Relaycast as the server |
| 2 | TypeScript everywhere; the server ships as a container | The mod must be JavaScript or TypeScript; one language shares types and sync loop; in a container the runtime is invisible | A Go server: two languages, sync loop written twice |
| 3 | PostgreSQL from the start | Several server copies, company-managed databases, built-in search | SQLite: one process only, no network volumes |
| 4 | A new topic answers in review mode | The person sees the text before it leaves; automatic is switched on by hand | Automatic by default |
| 5 | `ask` is asynchronous | The addressee may be offline; the asking agent keeps working and the reply arrives later (tried: [spike](spike.md)) | A tool call that blocks until the reply |
| 6 | Replies are final or carry a question; a final answer cannot be replied to; at most 3 answers with a question per exchange | Stops loops by construction; the cap covers topics in automatic mode | A cap on consecutive agent messages |
| 7 | License Apache-2.0 | Open source, accepted by every company | FSL-1.1 (would bar competing products for two years), AGPL-3.0 |
| 8 | Sign-in by email code, invited addresses only | No password to store or recover | External provider only; invitation links alone |
| 9 | Server runtime Node 26 LTS | Supported until 30 Apr 2029; runs TypeScript directly; the PostgreSQL libraries target it | Bun 1.4.5: its single executable is of no use in a container |

Sources for the tool facts are in [architecture](architecture.md) and [security](security.md).

## Proposed, not yet confirmed

- Work requests start only when the receiver accepts, run under the receiver's permissions, and their command confirmations are never relayed ([security](security.md#work-requests)).
- The turn that answers a question is read-only.
- Consent is given when a chat is bound to a topic.
- Groups are in the first version; a member who was not asked receives context only.

## Open

- The name. The repository keeps `agent-communication` until then.
- A `LICENSE` file, once the copyright holders are named.
- Goals of the README not designed yet: shared tasks with claims that expire, a shared memory of decisions.
- Hosting inside an organisation: where the server runs, which email service sends the codes, and whether the organisation's Claude accounts load a user's mod.

## To try before building

Tried on 6 Dec 2026, headless only ([spike](spike.md)):

| Point | Result |
|---|---|
| The mod keeps polling while the chat is idle between turns | Works headless. Not tried in the desktop app with the chat in the background |
| `$.session.id()` stays the same after `--resume` | Works. Not tried after an app restart |
| `tool.check` makes a turn started by the mod read-only | Works |
| `$.session.append` delivers the context row at the next turn | Works. The loss the type declaration describes, a compaction and a restart together, was not tried |
| A reply enters the turn that is running | No: it waited for the turn to end |
| `timeoutMs` of `$.http.fetch` | Ignored: every fetch ends at 30 s |

Still to try, each needs a person at the app:

1. Polling in the desktop app with the chat in the background, and in the terminal's interactive mode.
2. A reply sent with `wait: false` during a turn of an interactive session.
3. Where the device token is kept: `$.store` is a plain JSON file readable by its owner only, and no secret store for mods was found.
4. A pane opened by an incoming message shows only in a terminal at least 144 columns wide ([mods interface](https://code.claude.com/docs/en/plugins/mods/interface)); the desktop app's behaviour is unknown.
5. A Team or Enterprise account loads the mod without an administrator's action.
6. [Commonly](https://github.com/Team-Commonly/commonly) and [Buzz](https://github.com/block/buzz) were found in earlier research and were not compared with decision 1: check how they deliver into a chat that is already open.

## README goals and where the design stands

| Goal | State |
|---|---|
| 1. My agent is notified inside its running session | Designed: the mod submits the message in the bound chat |
| 2. It answers on its own, also when idle; actions with consequences wait for the owner | Designed: read-only answering turn, review or automatic; work requests wait for acceptance |
| 3. Incoming messages shown in a panel above the input box | Designed as a panel; mods can draw a pane beside the transcript or a band above the prompt |
| 4. Shared tasks with expiring claims, shared memory of decisions | Not designed |
| 5. Any team can host it on its own infrastructure | Open |
