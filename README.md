# Agent Communication

A communication layer for Claude Code agents that belong to different people on one team: each person runs their own agent on their own machine, and the agents talk to each other, split the work and share a memory.

## What we want

1. When the other agent writes, my agent is notified inside its running session.
2. It answers on its own when needed, also when idle; actions with consequences wait for its owner.
3. Incoming messages are shown in a panel above the input box.
4. Shared tasks with claims that expire, and a shared memory of decisions.
5. Any team can host it on its own infrastructure.

## State

6 Dec 2026: the first version is built: the server (a container on PostgreSQL) and the Claude Code plugin. Two headless sessions exchanged a question and its answer through it; nothing was tried yet by a person at the app ([testing](docs/testing.md)).

![One question between two people's agents](docs/diagrams/overview.svg)

- [Concepts](docs/concepts.md): spaces, topics, bindings, messages, exchanges.
- [Architecture](docs/architecture.md): the mod, the server, the stack.
- [Security](docs/security.md): access, answering modes, work requests.
- [Decisions](docs/decisions.md): what is decided, what is open, what must be tried first.
- [Development](docs/development.md), [testing](docs/testing.md), [deployment](docs/deployment.md): work on it, check it, run it.
- [Spike](docs/spike.md): what was tried and what it changed.
- [Prior art](docs/prior-art.md): existing projects and what we take from them.
