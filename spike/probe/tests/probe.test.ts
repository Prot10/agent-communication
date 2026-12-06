import { expect, test } from 'claude-code/testing'

// What Claude Code passes to a ui.render hook for the pane, apart from the app.
const PANE = {
  plugin: 'agentcomm-probe',
  component: 'Pane',
  requestId: 'agentcomm-probe',
  viewport: { columns: 120, rows: 40 },
  props: {
    title: 'Agent Communication probe',
    isFocused: true,
    bodyColumns: 80,
    placement: 'inline',
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
} as const

test('the pane draws and answers presses in the terminal and the desktop app', async ($, on) => {
  on('session.id', () => ({ value: '11111111-2222-3333-4444-555555555555' }))
  // `$.ui.ask` reaches a test as a call to the AskUserQuestion tool.
  on('tool.call', ($, e) => ({ result: { answers: { [e.questions[0].question]: 'Bind' } } }))
  on('ui.notify', () => ({ value: { isSent: true, channel: 'test' } }))

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect(await ui.find({ type: 'Text', text: `app: ${surface}` })).toBeDefined()

    await ui.press({ key: 'ask' })
    expect(await ui.find({ type: 'Text', text: 'consent prompt answered: Bind' })).toBeDefined()

    await ui.press({ key: 'notify' })
    expect(await ui.find({ type: 'Text', text: /^notification: .*"isSent":true/ })).toBeDefined()

    await ui.input({ key: 'draft', text: 'line one\nline two' })
    expect(await ui.find({ type: 'Text', text: 'submitted: "line one\\nline two"' })).toBeDefined()

    await ui.select({ key: 'mode', value: 'automatic' })
    expect(await ui.find({ type: 'Text', text: 'mode picked: automatic' })).toBeDefined()
    await ui.unmount()
  }
})
