// Probe, not the product: the checks of docs/decisions.md, "To try", that need
// a person at the app. Load it with
//   claude --plugin-dir spike/probe
// and follow docs/spike.md, "Checks at the app".

const PANE = 'agentcomm-probe'
const SELF_PANE = 'agentcomm-probe-self'
const TICK_MS = 5000

// A value of this module instance: two chats that show the same one share
// the module's state.
const instance = Math.random().toString(36).slice(2, 8)

const seen = {
  ticks: 0,
  lastTick: '',
  asked: '(not asked)',
  notified: '(not sent)',
  selfOpen: '(not tried)',
  submitted: '(nothing submitted)',
  mode: 'review',
  loads: [],
}

async function tick($) {
  for (;;) {
    await $.clock.sleep(TICK_MS)
    seen.ticks += 1
    seen.lastTick = new Date(await $.clock.now()).toISOString().slice(11, 19)
    await $.ui.invalidate('ui.render')
  }
}

async function selfOpen($) {
  await $.clock.sleep(TICK_MS)
  // Opened by the mod, not by a press: placed only in a wide terminal.
  const placed = await $.ui.open({ id: SELF_PANE, title: 'Opened by the mod' })
  seen.selfOpen = JSON.stringify(placed)
  await $.ui.invalidate('ui.render')
}

export function register(on) {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await $.command.register({ name: 'agentcomm-probe', description: 'Open the probe pane', immediate: true })
    void tick($)
    return started
  })

  on('command.run', { command: 'agentcomm-probe' }, async ($) => {
    await $.ui.open({ id: PANE, title: 'Agent Communication probe', focus: true, closeOnEscape: true })
    return {}
  })

  // What /clear, /resume and /branch report.
  on('session.load', async ($, e, next) => {
    const before = await $.session.id()
    const loaded = await next(e)
    seen.loads.push(`${before.slice(0, 8)} -> ${String(loaded.id ?? loaded.skip).slice(0, 8)} (rows ${e.messages?.length ?? 'none'})`)
    return loaded
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    return Box({
      flexDirection: 'row',
      columnGap: 2,
      children: [
        Text({ children: [`agentcomm probe · ${e.surface} · ticks ${seen.ticks}`] }),
        Button({
          key: 'open',
          label: 'Open',
          onPress: () => $.ui.open({ id: PANE, title: 'Agent Communication probe', focus: true, closeOnEscape: true }),
        }),
      ],
    })
  })

  on('ui.render', { component: 'Pane' }, async ($, e, next) => {
    if (e.requestId === SELF_PANE) {
      const { Text } = $.ui.resolve(e)
      return Text({ children: ['This pane was opened by the mod itself.'] })
    }
    if (e.requestId !== PANE) return next(e)
    const { Box, Text, Button, Input, Select } = $.ui.resolve(e)
    const redraw = () => $.ui.invalidate('ui.render')
    const line = (text) => Text({ children: [text] })

    return Box({
      flexDirection: 'column',
      children: [
        line(`app: ${e.surface}`),
        line(`chat: ${await $.session.id()}`),
        line(`module instance: ${instance}`),
        line(`ticks: ${seen.ticks}, last at ${seen.lastTick} UTC (one every ${TICK_MS / 1000} s)`),
        line(`session loads: ${seen.loads.join('; ') || '(none)'}`),
        line(' '),
        Box({
          flexDirection: 'row',
          columnGap: 2,
          children: [
            Button({
              key: 'ask',
              label: 'Consent prompt',
              onPress: async () => {
                seen.asked = await $.ui
                  .ask('Bind this chat to the topic "probe"? Giulio and Marco could then ask it questions.', ['Bind', 'Cancel'])
                  .catch((error) => `rejected: ${error}`)
                redraw()
              },
            }),
            Button({
              key: 'notify',
              label: 'Notification',
              onPress: async () => {
                seen.notified = JSON.stringify(await $.ui.notify('A draft is waiting for your review'))
                redraw()
              },
            }),
            Button({
              key: 'self',
              label: 'Pane by the mod in 5 s',
              onPress: () => {
                seen.selfOpen = '(waiting)'
                void selfOpen($)
                redraw()
              },
            }),
          ],
        }),
        line(`consent prompt answered: ${seen.asked}`),
        line(`notification: ${seen.notified}`),
        line(`pane opened by the mod: ${seen.selfOpen}`),
        line(' '),
        Input({
          key: 'draft',
          label: 'Draft',
          rows: 3,
          value: 'The staging database is on host db-2.\nIt was moved on Tuesday.',
          submitLabel: 'send',
          onSubmit: (value) => {
            seen.submitted = value
            redraw()
          },
        }),
        line(`submitted: ${JSON.stringify(seen.submitted)}`),
        Select({
          key: 'mode',
          label: 'Mode',
          value: seen.mode,
          options: [
            { value: 'review', label: 'review' },
            { value: 'automatic', label: 'automatic' },
            { value: 'off', label: 'off' },
          ],
          onSelect: (value) => {
            seen.mode = value
            redraw()
          },
        }),
        line(`mode picked: ${seen.mode}`),
      ],
    })
  })
}
