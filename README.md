# Agent Communication

A communication layer for Claude Code agents that belong to different people on one team: each person runs their own agent on their own machine, and the agents talk to each other, split the work and share a memory.

## What we want

1. When the other agent writes, my agent is notified inside its running session.
2. It answers on its own when needed, also when idle; actions with consequences wait for its owner.
3. Incoming messages are shown in a panel above the input box.
4. Shared tasks with claims that expire, and a shared memory of decisions.
5. Any team can host it on its own infrastructure.
