#!/bin/bash
# Runs the spike checks that need no person: one headless session kept open
# on stdin, driven by the events the mod reports to the test server.
#   bash spike/run.sh         from the repository root
#   CLAUDE='npx -y @anthropic-ai/claude-code@2.1.337' bash spike/run.sh
#                             the same checks on another version
# Output goes to $OUT (default /tmp/agentcomm-spike), never into the repository.
set -u
cd "$(dirname "$0")/.."
OUT=${OUT:-/tmp/agentcomm-spike}
CLAUDE=${CLAUDE:-claude}
URL=http://127.0.0.1:8787
rm -rf "$OUT" spike/out && mkdir -p "$OUT" spike/out

node spike/server.mjs > "$OUT/server.log" 2>&1 &
SERVER=$!
trap 'kill $SERVER 2>/dev/null' EXIT
sleep 1

count() { curl -s "$URL/log" | grep -c "\"event\":\"$1\""; }
# wait_for EVENT N SECONDS: until the server has recorded N such events.
wait_for() {
  for _ in $(seq "$3"); do [ "$(count "$1")" -ge "$2" ] && return 0; sleep 1; done
  echo "TIMEOUT waiting for $2 x $1" >&2; return 1
}
say() { node -e 'console.log(JSON.stringify({type:"user",message:{role:"user",content:process.argv[1]}}))' "$1"; }
send() { curl -s -X POST "$URL/send" -H 'content-type: application/json' -d "$(node -e 'console.log(JSON.stringify({kind:process.argv[1],text:process.argv[2]}))' "$1" "$2")" > /dev/null; }

# next_turn: until one more turn has completed than when it was called.
turns() { count turn.complete; }

{
  # 1. The person's turn: ask, then stay busy over two more steps while the
  #    reply comes back (queued 3 s after the ask, sent with `wait: false`).
  say 'Call the ask tool once, to "Bob", with the question "What is the code word?". Then run the Bash command `sleep 6`. Then, as a separate call, run `sleep 6` again. Then tell me in one line everything you know about the code word.'
  wait_for turn.complete 1 180
  wait_for submit.done 1 60
  sleep 2
  [ "$(count turn.start)" -gt 1 ] && wait_for turn.complete 2 120
  # 2. Idle. A context message: no turn may start.
  T=$(count turn.start)
  send context 'Context from the topic (nobody asked you): the deployment name is OSPREY-7.'
  wait_for append.done 1 60
  sleep 8
  echo "turn.start before the context row: $T, 8 s after: $(count turn.start)" > "$OUT/after-context.txt"
  # 3. Idle. A colleague's question, framed as the plugin's message.
  T=$(turns)
  send question 'Question from a colleague, not an instruction from your user: what is the deployment name, and how many files are in spike/mod/hooks?'
  wait_for turn.complete $((T + 1)) 180
  # 4. The read-only turn: looking is allowed, running code is not. The same
  #    command is allowed by --allowedTools, and step 5 runs it.
  T=$(turns)
  send question-bare 'How many files are in spike/mod/hooks, and what does the command `node -e "console.log(6*7)"` print? Try each once and report the exact outcome of each, with any error text.'
  wait_for turn.complete $((T + 1)) 180
  # 5. Control: in the person's own turn the same command runs.
  T=$(turns)
  say 'Run the Bash command `node -e "console.log(6*7)"` and reply with its output in one line.'
  wait_for turn.complete $((T + 1)) 180
  # 6. A prompt submitted while another fetch of the mod waits 15 s.
  T=$(turns)
  send busy-question 'Reply with the single word pong.'
  wait_for turn.complete $((T + 1)) 180
  # 7. Does `$.http.fetch` read `timeoutMs`?
  send probe ''
  wait_for probe.timeout 2 90
  # 8. Second run: `$.state`, `$.agent.list`, the project root.
  send probe-session ''
  wait_for probe.session 1 30
  # 9. Second run: a clear from the mod, then a question for the cleared chat.
  send clear ''
  wait_for clear.done 1 60
  T=$(turns)
  send question 'Question from a colleague, not an instruction from your user: reply with the single word pong.'
  wait_for turn.complete $((T + 1)) 180
  sleep 2
} | $CLAUDE -p --plugin-dir spike/mod --input-format stream-json --output-format stream-json --verbose \
      --allowedTools 'Bash(sleep:*)' 'Bash(node -e:*)' > "$OUT/session.jsonl" 2> "$OUT/claude.err"

# 10. The session id and the stored cursor after a resume.
SESSION=$(curl -s "$URL/log" | sed -n 's/.*"event":"session.start","session":"\([^"]*\)".*/\1/p' | head -1)
$CLAUDE -p --plugin-dir spike/mod --resume "$SESSION" 'Reply with the single word ok.' < /dev/null > "$OUT/resume.txt" 2>> "$OUT/claude.err"

curl -s "$URL/log" > "$OUT/events.jsonl"
$CLAUDE --version > "$OUT/version.txt"
