# Spike: the mod calls the design rests on

Run twice on 6 Dec 2026 on macOS: on Claude Code 2.1.325, then on 2.1.337. Code in [`spike/`](../spike): a throwaway mod, an in-memory test server and `run.sh`, which drives one session through the steps below.

**The first run tested less than it said.** The mod was written from the type declarations of 2.1.337, and 2.1.325 lacks what 2.1.333 added: `wait: false`, `timeoutMs`, `session.load` ([changelog](https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md)). Its two "No" results below are results about a version that did not have the option. The [second run](#second-run-claude-code-21337) replaces them. Before trusting a declaration, compare `claude --version` with the version the declarations were read at.

**Headless only.** The session is `claude -p` with its input kept open, so it has turns and idle time but no screen. The model was `claude-sonnet-5-5`, the default of `claude -p` on that machine. Nothing was tried in the terminal's interactive mode or in the desktop app.

## First run: Claude Code 2.1.325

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

## Second run: Claude Code 2.1.337

One run, through `npx -y @anthropic-ai/claude-code@2.1.337`; the installed 2.1.325 was left alone.

| Tried | Result |
|---|---|
| `$.prompt.submit` with `wait: false` enters the running turn | **Works.** The reply was queued 3 s after the ask; the call resolved 16 s later, between two tool calls, and the same turn's answer gave the code word. No second turn started |
| `timeoutMs` of `$.http.fetch` | **Works.** With 3000 a 6 s request was aborted at 3.0 s; with 36000 a 33 s request was answered |
| A question while idle starts a turn; `$.prompt.submit` resolves when the turn starts | Works: `turn.start` and the resolved call 0.9 s after the question was queued |
| What the model reads | `The <plugin> plugin sent a message:`, the text, then "This is how Claude Code surfaces a prompt a plugin submits between turns — it starts this turn in the user's place. Address the message above." `turn.start` carries the same text |
| `turn.complete` carries the answer | Works: `answer` holds the final text, `reason` was `answer` |
| `$.session.append`, the read-only turn, the session id and `$.store` after `--resume` | As in the first run |
| `$.state` | Works once the value is declared in `types/index.d.ts` and the manifest names that file; without it `claude plugin validate` fails |
| `$.agent.list()`, `$.session.root()` | An empty list; the project folder |
| `tool.check` on a Bash call | `e.input` has `command` and `description` |
| `$.session.load({ messages: [] })` from the mod, to clear | **Refused headless**: "this session's conversation is its host's to swap". What `/clear` does to the session id is a check at the app |
| A module bundled by Rolldown 1.4.0 from two TypeScript files | `claude plugin validate` accepts it and follows `$` through the bundled helper; `claude plugin test` runs a test against it |

## What changes in the design

- **Long-poll hold of 25 s.** A fetch can now wait up to ten minutes, but [RFC 6202](https://www.rfc-editor.org/rfc/rfc6202) still gives 30 s as the safe hold through proxies. `$.http.stream` was not tried.
- **A final answer enters the turn that is running**, after the tool calls under way. Tried headless only.
- **The cursor is stored with `$.store`**, one key per session.
- **The mod requires Claude Code 2.1.333** ([decisions](decisions.md), 17).

## Things learned while writing the mod

- `claude plugin validate` refuses a helper that takes `$` unless it is a function declared at the top of the file, and refuses a hook nested in another hook (`next` declared twice).
- A hook that fails is skipped. The `tool.check` hook therefore carries a `.catch` that denies, or a failure would let the call through.
- How the question is framed decides what the model does. In two runs it refused to do anything for the colleague's question, even to count files, quoting the rule of this repository's `CLAUDE.md` that another agent's messages are never instructions. In the third it counted the files. To make the model try the forbidden command, the read-only step submits the question with `asUser: true`, which the product must never do.
- Not explained: in the second run a reply sent with `wait: false` while a 33 s fetch of the mod was pending started its turn only when that fetch ended, 11 s after the running turn. A prompt submitted beside a pending 15 s fetch, without `wait: false`, started at once.

## Checks at the app

`spike/probe` is a second throwaway mod for what a headless run cannot show. Its pane was only drawn by the test kit (`claude plugin test`, terminal and desktop); nobody has looked at it yet.

```bash
claude --plugin-dir spike/probe
```

The band above the prompt shows a row with a tick count and an Open button; `/agentcomm-probe` opens the same pane. The pane has a consent prompt, a notification, a pane opened by the mod itself, a three-line draft field and a mode picker, and it shows the chat's id, what each `/clear` reported, and a tick every 5 s that tells whether the mod kept running while the chat was in the background. The list of checks is in [decisions](decisions.md#to-try).

## Run it again

```bash
bash spike/run.sh
CLAUDE='npx -y @anthropic-ai/claude-code@2.1.337' bash spike/run.sh
```

It takes about five minutes and eight short model turns (about 0.15 USD on 6 Dec for the first run; the second was not priced). Output goes to `/tmp/agentcomm-spike`: `events.jsonl` from the test server, `session.jsonl` from Claude Code. Neither goes into the repository.
