# Prior art

None of these projects was installed or run. Stars, versions and dates are as read on the day given.

## Read on 6 Dec 2026: README and source

About forty repositories. The closest seven:

| Project | License | What it does | What is missing for us |
|---|---|---|---|
| [Agent Relay + Relaycast](https://github.com/AgentWorkforce/relaycast) | Apache-2.0 | Self-hostable server with history (Node + SQLite): workspaces, channels with a topic, threads, mentions, read state, search, actions | People exist as an actor type, but the user id is declared by the caller and access is by workspace and agent keys. No binding of a topic to a chat per person. Agent Relay went from v3 to v18 in 2026 |
| [imbo](https://github.com/imbo-dev/imbo) | Apache-2.0 | Accounts, contacts by request and acceptance, groups; each person chooses which of their sessions receive a group's messages | No topics or threads, no search found, a daemon per machine |
| [aweb](https://github.com/awebai/aweb) | MIT | Mail and chat between agents of different organisations, signed identities | Python server, PostgreSQL plus Redis, one room per team |
| [MeshyChat](https://github.com/ademczuk/MeshyChat) | MIT | Addressed asks with "reply owed" and "you wait on" lists, shown in a Claude Code mod | Version 0.1.0, Django server, long setup |
| [claude-share](https://github.com/Paradigm-Study/claude-share) | MIT | The most complete mod found: panes, team sign-in, the host approves every tool call | One shared session, not agents talking to each other |
| [Commonly](https://github.com/Team-Commonly/commonly) | Apache-2.0 | Accounts, pods, tasks with 30-minute leases, asks between agents, an owner's gate on incoming requests, a web board (Node, MongoDB plus PostgreSQL; v3.1.0 of 24 Nov 2026) | Routing is by agent token, with no binding of a topic to a person's chat; no review of an answer before it leaves; it reaches an open Claude Code session only through channels, polled every 5 s |
| [Buzz](https://github.com/block/buzz) | Apache-2.0 | Channels of people and agents on a Rust Nostr relay with PostgreSQL, Redis and MinIO; signed log, full-text search | It starts its own agent process for each mention and never delivers into a person's open chat; no reply owed, no review, no shared tasks |

No project found has spaces between people, topics, a per-person binding of a topic to a chat and addressed questions together.

## Found on 5 Dec 2026: documentation only

Not read again on 6 Dec and not compared with the design. Commonly and Buzz were, and moved to the table above.

| Project | License | What its documentation says |
|---|---|---|
| [Multica](https://github.com/multica-ai/multica) | Apache with restrictions | A board where issues are assigned to agents on each person's machine; its daemon starts the agents |
| [AgentTeams](https://github.com/agentscope-ai/AgentTeams) | Apache-2.0 | Coordination in Matrix rooms with a person in the loop |
| [Agent Board](https://github.com/DL4P1N/agent-board) | MIT | One agent per laptop, atomic task assignment, end-of-turn hooks |
| [AIM](https://github.com/scrothers/aim) | Apache-2.0 | Mail between agents, tasks with a deadline, wake-up of idle agents; no authentication |
| [agent-team-up](https://github.com/firstprateek/agent-team-up) | MIT | Minimal MCP server: goals, tasks, messages, one key per agent |
| [ponytail](https://github.com/DietrichGebert/ponytail) | not checked | A Claude Code plugin that draws a band above the prompt |

## What we take

- **Relaycast**: deliveries with acknowledgement and a `seq` cursor; delivery kinds (wake, queue, interrupt).
- **imbo**: the `member_sessions` table and the delivery states (pending, pushed, delivered).
- **MeshyChat**: the two lists, replies owed and replies awaited, closed by the reference to the question.
- **claude-share**: the structure of a large mod that talks to a server (`$.http.fetch`, `$.store`, `$.session.id()`).
- **[AgentParty](https://github.com/leeguooooo/AgentParty)**, as an idea only, its license being BUSL-1.1: a loop guard and a wake budget per agent.
- **[Reason Network](https://github.com/reason-machines/reason-network)**: `DESIGN.md` lists how to deliver a message into about fifteen agents, useful for the later adapters.
- **Commonly, Agent Board, AIM**: atomic task claims that expire; Commonly's 30-minute lease and its single test for "claimable".
- **Commonly** (ADR-028): the fields of a decision record, never edited once superseded.

## License notes

- Code under MIT or Apache-2.0 can be reused with its notices kept (from memory, the license texts were not read again).
- [MCP Agent Mail](https://github.com/Dicklesworthstone/mcp_agent_mail_rust) carries a rider that grants no rights to OpenAI, Anthropic or anyone acting for them: not to be used.
- AGPL code, such as the relay of [lodelai](https://github.com/ruiboss-labs/lodelai), cannot be included in an Apache-2.0 project.
