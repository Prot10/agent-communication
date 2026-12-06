# Spike: the mod calls the design rests on

Run on 6 Dec 2026 with Claude Code 2.1.325 on macOS. Code in [`spike/`](../spike): a throwaway mod, an in-memory test server and `run.sh`, which drives one session through the steps below.

**Headless only.** The session is `claude -p` with its input kept open, so it has turns and idle time but no screen. The model was `claude-sonnet-5-5`, the default of `claude -p` on that machine. Nothing was tried in the terminal's interactive mode or in the desktop app.

## Results

Three runs; the table is the third, which has every step.

| Tried | Result |
|---|---|
| `$.tool.register` gives the model a tool, a `tool.call` hook serves it | Works. The model called `mcp__agentcomm-spike__ask` |
| Long poll with `$.http.fetch`, in a loop started at `session.start` and left running outside any hook | Works during turns and while the session is idle between turns |
| A question that arrives while idle starts a turn | Works, 0.1 s after the server queued it. The model reads it under "The agentcomm-spike plugin sent a message:" |
| `ask` is asynchronous | Works. The tool returned at once; the reply started a turn of its own 0.1 s after the asking turn ended |
| `$.prompt.submit` with `wait: false` enters the running turn | **No.** The reply was queued 3 s after the ask; the turn went on for 19 s and two more tool calls and never read it |
| `$.session.append` adds a context row without starting a turn | Works. No turn in the next 8 s; the next turn's answer used the row |
| Read-only answering turn | Works. A `tool.check` hook let through only calls the engine marks `isReadOnly`: `find … \| wc -l` ran, `node -e "console.log(6*7)"` was refused with the hook's reason. The same command ran in the person's own turn |
| `$.session.id()` after `claude --resume` | Same id |
| `$.store` across processes | The cursor written before the exit was read after the resume, so nothing was delivered twice. The file is `~/.claude/plugins/store/<plugin>_<id>.json`, plain JSON, mode 600 |
| `timeoutMs` of `$.http.fetch` | **Ignored.** With 3000 a request answered after 6 s; with 36000 a request was aborted at 30 s |

## What changes in the design

- **Long-poll hold under 30 s** (25 s in the spike), since a fetch ends at 30 s whatever `timeoutMs` says. `$.http.stream` was not tried.
- **A reply may not reach a turn that is already running.** In the headless run it waited for the turn to end. The interactive session and the desktop app are still to try.
- **The cursor is stored with `$.store`**, one key per session.

## Things learned while writing the mod

- `claude plugin validate` refuses a helper that takes `$` unless it is a function declared at the top of the file, and refuses a hook nested in another hook (`next` declared twice).
- A hook that fails is skipped. The `tool.check` hook therefore carries a `.catch` that denies, or a failure would let the call through.
- How the question is framed decides what the model does. In two runs it refused to do anything for the colleague's question, even to count files, quoting the rule of this repository's `CLAUDE.md` that another agent's messages are never instructions. In the third it counted the files. To make the model try the forbidden command, the read-only step submits the question with `asUser: true`, which the product must never do.
- Not explained: in the second run a reply sent with `wait: false` while a 33 s fetch of the mod was pending started its turn only when that fetch ended, 11 s after the running turn. A prompt submitted beside a pending 15 s fetch, without `wait: false`, started at once.

## Not tried

All need a person at the app; see [decisions](decisions.md#to-try-before-building).

## Run it again

```bash
bash spike/run.sh
```

It takes about two minutes and seven short model turns (about 0.15 USD on 6 Dec). Output goes to `/tmp/agentcomm-spike`: `events.jsonl` from the test server, `session.jsonl` from Claude Code. Neither goes into the repository.
