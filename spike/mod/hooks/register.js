// Spike, not the product: tries the mod calls listed in docs/decisions.md,
// "To try before building". Signatures are those of
// https://github.com/anthropics/claude-code/blob/main/mods/types/claude-code.d.ts
// read on 6 Dec 2026. The first run was on Claude Code 2.1.325, which lacks
// the calls added in 2.1.333 (`wait: false`, `timeoutMs`, `session.load`);
// the second run, on 2.1.337, adds the probes marked "second run".
//
// The test server (spike/server.mjs) holds GET /sync until a message is
// queued, and records what this mod reports at POST /log.

const DEFAULT_SERVER = 'http://127.0.0.1:8787'
// Hold time of one long poll, in seconds. 30 s is the safe value of RFC 6202,
// but `$.http.fetch` ended at 30 s with `timeoutMs: 40000` set (see
// `probeTimeouts`), so the hold stays under it.
const HOLD_SECONDS = 25
// The name `$.tool.register` answers for the tool `ask` of this plugin.
const ASK_TOOL = 'mcp__agentcomm-spike__ask'
const READ_ONLY = "This turn answers a colleague's question and is read-only."
// Second run: a value held by the host for the session (`$.state`).
const PROBE_STATE = { plugin: 'agentcomm-spike', key: 'probe' }

const state = {
  server: DEFAULT_SERVER,
  isStarted: false,
  // The turn started by a colleague's question, while it runs.
  answeringTurn: null,
  // Set when a question was submitted and its turn has not started yet.
  isQuestionWaiting: false,
}

async function post($, path, body) {
  const res = await $.http.fetch(`${state.server}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  return res.text ? JSON.parse(res.text) : {}
}

async function log($, event, data = {}) {
  await post($, '/log', { event, ...data }).catch(() => {})
}

async function deliver($, message) {
  if (message.kind === 'context') {
    // Context for a member who was not asked: no turn starts.
    const answer = await $.session.append({
      message: { type: 'user', content: [{ type: 'text', text: message.text }] },
    })
    await log($, 'append.done', { id: message.id, answer })
    return
  }
  if (message.kind === 'probe') return probeTimeouts($)
  if (message.kind === 'probe-session') return probeSession($)
  if (message.kind === 'clear') return clearSession($)
  // Test only: is a prompt held back while another fetch of the mod waits?
  if (message.kind === 'busy-question') void $.http.fetch(`${state.server}/hold?seconds=15`).catch(() => {})
  if (message.kind === 'question' || message.kind === 'question-bare') state.isQuestionWaiting = true
  const args = { text: message.text }
  // `wait: false` enters the running turn; absent, it waits for idle.
  if (message.kind === 'reply') args.wait = false
  // Test only: without the plugin's frame the model does try the tools, which
  // is what exercises the `tool.check` hook. The product never does this.
  if (message.kind === 'question-bare') args.asUser = true
  await log($, 'submit.call', { id: message.id, kind: message.kind })
  const answer = await $.prompt.submit(args)
  await log($, 'submit.done', { id: message.id, kind: message.kind, origin: answer.origin })
}

// Second run: what the gate of the product needs to read.
async function probeSession($) {
  const written = await $.state.set(PROBE_STATE, { turn: 'abc' })
  const read = await $.state.get(PROBE_STATE)
  const agents = await $.agent.list()
  await log($, 'probe.session', {
    stateSet: written,
    stateGet: read,
    agents: agents.length,
    root: await $.session.root(),
    cwd: await $.session.cwd(),
  })
}

// Second run: `{ messages: [] }` clears, as `/clear` does.
async function clearSession($) {
  const before = await $.session.id()
  const answer = await $.session.load({ messages: [] })
  await log($, 'clear.done', { before, answer, after: await $.session.id() })
}

// Does `$.http.fetch` read `timeoutMs`, below and above its 30 s default?
async function probeTimeouts($) {
  for (const [holdSeconds, timeoutMs] of [[6, 3000], [33, 36000]]) {
    const startedAt = await $.clock.now()
    let outcome = 'answered'
    try {
      await $.http.fetch(`${state.server}/hold?seconds=${holdSeconds}`, { timeoutMs })
    } catch (error) {
      outcome = String(error).slice(0, 160)
    }
    const elapsedMs = (await $.clock.now()) - startedAt
    await log($, 'probe.timeout', { holdSeconds, timeoutMs, elapsedMs, outcome })
  }
}

async function poll($, session) {
  // The cursor outlives the process, or a resumed chat reads everything again.
  const key = `cursor:${session}`
  let cursor = Number((await $.store.get(key)) ?? 0)
  await log($, 'cursor.read', { cursor })
  for (;;) {
    try {
      const res = await $.http.fetch(
        `${state.server}/sync?session=${encodeURIComponent(session)}&since=${cursor}&hold=${HOLD_SECONDS}`,
        { timeoutMs: (HOLD_SECONDS + 10) * 1000 },
      )
      const body = JSON.parse(res.text)
      cursor = body.cursor
      for (const message of body.messages) {
        try {
          // Second run: does the loop of the old chat still run after a clear?
          const now = await $.session.id()
          if (now !== session) await log($, 'poll.session.changed', { started: session, now })
          await deliver($, message)
        } catch (error) {
          await log($, 'deliver.error', { id: message.id, error: String(error) })
        }
        await $.store.set(key, message.id)
      }
    } catch (error) {
      await log($, 'poll.error', { error: String(error) })
      await $.clock.sleep(2000)
    }
  }
}

export function register(on) {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    if (state.isStarted) return started
    state.isStarted = true
    state.server = (await $.env.get('AGENTCOMM_SPIKE_SERVER').catch(() => undefined)) || DEFAULT_SERVER
    const session = await $.session.id()
    await log($, 'session.start', { session })

    const { tool } = await $.tool.register({
      name: 'ask',
      description:
        "Ask a colleague's agent a question. Returns at once; the reply arrives later as a message from this plugin.",
      inputSchema: {
        type: 'object',
        properties: { to: { type: 'string' }, question: { type: 'string' } },
        required: ['to', 'question'],
      },
      isDeferred: false,
    })
    await log($, 'tool.registered', { tool, isExpectedName: tool === ASK_TOOL })

    // Outside any hook from here on: the loop outlives `session.start`.
    void poll($, session)
    return started
  })

  on('tool.call', { tool: ASK_TOOL }, async ($, e) => {
    const sent = await post($, '/ask', { to: e.to, question: e.question })
    await log($, 'tool.call', { tool: ASK_TOOL, to: e.to })
    return { result: `Sent to ${e.to} as message ${sent.id}. The reply will arrive later.` }
  }).catch(() => ({ result: 'The question could not be sent.' }))

  // Read-only answering turn: only what the tool itself declares read-only
  // runs. `isReadOnly` is absent when the tool cannot say, read as a write.
  on('tool.check', async ($, e, next) => {
    if (state.answeringTurn === null || e.agentId !== undefined) return next(e)
    if (e.isReadOnly === true || e.tool === ASK_TOOL) {
      // Second run: the fields a path check would read.
      await log($, 'tool.check.passed', { tool: e.tool, input: Object.keys(e.input ?? {}), agentId: e.agentId })
      return next(e)
    }
    await log($, 'tool.check.denied', { tool: e.tool, turn: state.answeringTurn, input: Object.keys(e.input ?? {}) })
    return { decision: 'deny', reason: READ_ONLY }
    // Without a `.catch` a hook that fails is absent, and the call would go on.
  }).catch(($, e, next) => (next.called ? next(e) : { decision: 'deny', reason: READ_ONLY }))

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined && state.isQuestionWaiting) {
      state.isQuestionWaiting = false
      state.answeringTurn = e.turnId
    }
    await log($, 'turn.start', {
      turn: e.turnId,
      isAnswering: state.answeringTurn === e.turnId,
      text: e.text.slice(0, 80),
    })
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (e.turnId === state.answeringTurn) state.answeringTurn = null
    await log($, 'turn.complete', { turn: e.turnId, reason: e.reason, answer: String(e.answer).slice(0, 120) })
    return done
  })

  // Second run: what a clear, a resume or a branch reports.
  on('session.load', async ($, e, next) => {
    const before = await $.session.id()
    const loaded = await next(e)
    await log($, 'session.load', { before, loaded, id: e.id, rows: e.messages?.length })
    return loaded
  })
}
