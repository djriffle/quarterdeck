import { expect, mock, test } from 'claude-code/testing'

import { GOAL_SYSTEM, UNATTENDED_GOAL_SYSTEM, goalPrompt, parseGoal } from '../hooks/makegoal'

const USAGE = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }

const PANE = {
  plugin: 'quarterdeck-noslurm',
  component: 'Pane',
  requestId: 'makegoal',
  surface: 'terminal',
  props: {
    title: 'Make goal',
    isFocused: true,
    bodyColumns: 100,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
} as const

const MESSAGES = [
  { role: 'user', text: 'Rebuild Fig 2 on the new seeds and get the layout check clean', toolUses: [] },
  { role: 'assistant', text: 'On it.', toolUses: [{ tool_use_id: 't1', tool: 'Read', input: { file_path: '/repo/fig2.py' } }] },
]

const DRAFT = 'Fig 2 rebuilt on all three seeds, passing the layout check with no collisions'

type World = { fills: string[]; runs: string[]; prompts: string[]; systems: string[]; toasts: string[]; settle: () => Promise<void> }

function world(on: any, opts: { sonnet?: unknown; messages?: unknown[] } = {}): World {
  mock.store(on)
  const clock = mock.clock(on)
  const w: World = { fills: [], runs: [], prompts: [], systems: [], toasts: [], settle: () => clock.settle() }
  on('command.register', () => ({ value: { command: 'make-goal' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.close', () => ({ value: undefined }))
  on('ui.log', () => ({ value: undefined }))
  on('ui.toast', (_$: unknown, e: { text: string }) => {
    w.toasts.push(e.text)
    return { value: undefined }
  })
  on('session.messages', () => ({ value: opts.messages ?? MESSAGES }))
  on('model.complete', (_$: unknown, e: { model: string; prompt: string; system: string }) => {
    w.prompts.push(`${e.model}: ${e.prompt}`)
    w.systems.push(e.system)
    return { value: opts.sonnet ?? { isAnswered: true, text: JSON.stringify({ goal: DRAFT }), usage: USAGE } }
  })
  on('command.run', (_$: unknown, e: { command: string; args: string }) => {
    w.runs.push(`${e.command} ${e.args ?? ''}`.trim())
    return { text: '' }
  })
  on('prompt.fill', (_$: unknown, e: { text: string }) => {
    w.fills.push(e.text)
    return { isFilled: true }
  })
  return w
}

async function openCard($: any, w: World, hint = '', command = 'make-goal') {
  await $.command.run({ command, args: hint })
  const ui = await $.ui.mount(PANE)
  // The unawaited Sonnet draft lands a few real ticks after the open: wait for the draft or an error.
  for (let i = 0; i < 100 && !(await ui.find({ type: 'Text', text: new RegExp(`^(${DRAFT}|✗ .*)$`) })); i++) {
    await w.settle()
    await new Promise(r => (globalThis as any).setTimeout(r, 5))
  }
  return ui
}

test("Sonnet's goal must be JSON with a non-empty goal string; anything else throws", () => {
  expect(parseGoal('```json\n{"goal": "  Ship  the\\nfigure  "}\n```')).toBe('Ship the figure')
  expect(() => parseGoal('Sure, here is a goal')).toThrow(/did not answer JSON/)
  expect(() => parseGoal('{"name":"x"}')).toThrow(/no "goal" string/)
  expect(() => parseGoal('null')).toThrow(/no "goal" string/)
  expect(() => parseGoal('{"goal": "   "}')).toThrow(/empty goal/)
})

test('the prompt carries the current goal and the hint only when they exist', () => {
  expect(goalPrompt('T')).not.toContain('<current_goal>')
  const p = goalPrompt('T', 'old goal', 'figure work')
  expect(p).toContain('<current_goal>\nold goal\n</current_goal>')
  expect(p).toContain('<hint>\nfigure work\n</hint>')
})

test('the card shows the Sonnet draft; Apply runs /goal with it and the goal atom follows', async ($, on) => {
  const w = world(on)
  const ui = await openCard($, w, 'focus on the figure')
  expect(w.prompts).toHaveLength(1)
  expect(w.prompts[0]).toMatch(/^sonnet: /)
  expect(w.prompts[0]).toContain('Rebuild Fig 2')
  expect(w.prompts[0]).toContain('<hint>\nfocus on the figure\n</hint>')
  expect(w.prompts[0]).not.toContain('<current_goal>')
  expect(await ui.find({ type: 'Text', text: DRAFT })).toBeTruthy()
  expect(await ui.find({ type: 'Text', text: 'no /goal set' })).toBeTruthy()

  await ui.press({ key: 'makegoal-apply' })
  await w.settle()
  expect(w.runs).toContain(`goal ${DRAFT}`)
  expect(w.toasts.join('\n')).toContain(`Goal set: ${DRAFT}`)
  await ui.unmount()
  // register.tsx's /goal hook recorded it: the next card shows it as the current goal.
  const again = await openCard($, w)
  expect(w.prompts[1]).toContain(`<current_goal>\n${DRAFT}\n</current_goal>`)
  await again.unmount()
})

test('a goal already set is shown on the card and given to Sonnet; Cancel leaves it alone', async ($, on) => {
  const w = world(on)
  await ($ as any).command.run({ command: 'goal', args: 'Fig 2 rebuilt on seed 42' })
  w.runs.length = 0
  const ui = await openCard($, w)
  expect(await ui.find({ type: 'Text', text: 'Fig 2 rebuilt on seed 42' })).toBeTruthy()
  expect(w.prompts[0]).toContain('<current_goal>\nFig 2 rebuilt on seed 42\n</current_goal>')

  await ui.press({ key: 'makegoal-cancel' })
  await w.settle()
  expect(w.runs).toEqual([])
  expect(w.fills).toEqual([])
  await ui.unmount()
})

test('Edit fills /goal with the draft into the prompt instead of running it', async ($, on) => {
  const w = world(on)
  const ui = await openCard($, w)
  await ui.press({ key: 'makegoal-edit' })
  await w.settle()
  expect(w.fills).toEqual([`/goal ${DRAFT}`])
  expect(w.runs.filter(r => r.startsWith('goal'))).toEqual([])
  await ui.unmount()
})

test('a Sonnet failure shows in red, offers no Apply, and sets no goal', async ($, on) => {
  const w = world(on, { sonnet: { isAnswered: false, reason: 'api-error', status: 529, error: 'overloaded_error', usage: USAGE } })
  const ui = await openCard($, w)
  const row = await ui.find({ type: 'Text', text: /Sonnet drafted no goal/ })
  expect(row?.text).toContain('api-error 529')
  expect(row?.props?.color).toBe('error')
  expect(await ui.find({ key: 'makegoal-apply' })).toBeFalsy()
  expect(w.runs.filter(r => r.startsWith('goal'))).toEqual([])
  await ui.unmount()
})

test('an empty session drafts nothing and says why', async ($, on) => {
  const w = world(on, { messages: [] })
  const ui = await openCard($, w)
  expect(w.prompts).toEqual([])
  expect(await ui.find({ type: 'Text', text: /nothing said in this session yet/ })).toBeTruthy()
  await ui.unmount()
})


test('/make-goal-tmux drafts with the unattended instructions and marks the card; Apply sets it the same way', async ($, on) => {
  const w = world(on)
  const ui = await openCard($, w, 'the overnight retrain', 'make-goal-tmux')
  expect(w.systems).toEqual([UNATTENDED_GOAL_SYSTEM])
  expect(w.prompts[0]).toContain('<hint>\nthe overnight retrain\n</hint>')
  expect(await ui.find({ type: 'Text', text: /DRAFT · UNATTENDED/ })).toBeTruthy()
  await ui.press({ key: 'makegoal-apply' })
  await w.settle()
  expect(w.runs).toContain(`goal ${DRAFT}`)
  await ui.unmount()
  // A plain /make-goal afterwards is back to the attended instructions.
  const again = await openCard($, w)
  expect(w.systems[1]).toBe(GOAL_SYSTEM)
  expect(await again.find({ type: 'Text', text: /DRAFT · UNATTENDED/ })).toBeFalsy()
  await again.unmount()
})

test('the unattended instructions rule out waiting on the person and ask for a morning summary', () => {
  expect(UNATTENDED_GOAL_SYSTEM).toMatch(/nobody watching/)
  expect(UNATTENDED_GOAL_SYSTEM).toMatch(/do not wait and do not guess/)
  expect(UNATTENDED_GOAL_SYSTEM).toMatch(/morning summary/)
})
