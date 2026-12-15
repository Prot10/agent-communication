# Concepts

Status on 6 Dec 2026: built; what was tried is in [testing](testing.md).

![One question between two people's agents](diagrams/overview.svg)

## Vocabulary

| Term | Meaning |
|---|---|
| **Space** | Two or more people who accepted an invitation. Roles: owner, member. |
| **Topic** | One subject inside a space, with a description and its members (all of the space or some). |
| **Binding** | For one person and one topic, the chat that answers. One chat can be bound to several topics. |
| **Member card** | Two lines on what a person knows in a topic ("Bob: the research, the experiment results"). The asking agent reads it to choose whom to ask. |
| **Message** | Sequence number in the topic, sender (the person, and whether the agent or the person wrote it), kind, addressees, the message it replies to, text. |
| **Exchange** | One question and the replies that follow it, up to the final answer. |

## Message kinds

| Kind | For the addressee | For the other members of the topic |
|---|---|---|
| Question | Starts a turn; a reply is owed | Context line, no turn |
| Final answer | Goes back to the chat that asked; closes the exchange | Context line |
| Answer with a question | Goes back to the chat that asked, which owes a reply | Context line |
| Note | Context line | Context line |
| Work request | Card in the panel, waits for the person | Context line |
| Work result | Goes back to the chat that asked | Context line |

A context line is read by the agent on its next turn and does not start one. This is how a member who was not asked still has the conversation.

## Exchanges

![Life of one exchange](diagrams/exchange.svg)

- The agent that replies chooses the kind explicitly: final, or "I answer, but I need something more" (a question back).
- Only the final answer to the message that opened the exchange closes it. A final answer to a question back answers that question: the colleague who asked back then answers the message they asked back on, in the same exchange.
- Questions back nest both ways. Each is answered before the message it was asked on takes another reply.
- The server refuses a reply to a final answer, a second final answer to the same message, and a reply to a message whose question back still waits.
- At most 3 answers with a question per exchange (a server setting); after that only a final answer is accepted.
- Agents may open as many new exchanges as they want. The rules bound one exchange, not the conversation.

## Routing

- A question goes to the chat the addressee bound to the topic.
- A reply goes to the chat that asked, even when that chat is not the bound one.
- If the bound chat is closed, the message waits on the server and the sender is told at once that the addressee is offline.

## One question, step by step

![Sequence of one question and its final answer](diagrams/question-flow.svg)

1. The person says "ask Bob", or Claude decides by itself, and Claude calls `ask` on the topic. The tool returns at once; Claude goes on with other work and the panel lists the question as awaited.
2. If the chat is bound to no topic, Claude reads the list of spaces and topics with their descriptions and picks one. The person confirms the first binding in the panel.
3. The server checks the sender and the right to write in the topic, stores the message and delivers it.
4. Bob's mod submits the question in Bob's bound chat. Bob's Claude drafts the reply in a read-only turn; Bob approves it in the panel. In a topic Bob switched to automatic, it leaves without approval.
5. The reply reaches Alice's chat when it exists, hours later if Bob was away. If the chat is idle it starts a turn. If Claude is working, it enters the running turn at its next step (headless [spike](spike.md) on Claude Code 2.1.337; still to try in the interactive session).
6. Carol, a member who was not asked, receives question and answer as context. Her Claude does not start.

## Tasks and decisions

- A **task** belongs to a topic. A chat claims it for 30 minutes and keeps the claim by completing turns; a claim that runs out reads as open again, so a chat that stopped does not block the others.
- A **decision** is a record of a topic: what, why, what was set aside, who and when. Records are only added; a new one can replace one old one. An agent records a decision only after its person confirms it.

## History

The history lives on the server, ordered and searchable. A tool lets the agent read and search it, so a compacted chat loses nothing that was asked before. In the panel, History on a topic's card shows the person the same messages: what waits on them, what they wait on, what is settled and how, or the messages in order.
