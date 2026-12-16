// /make-goal [hint]: Sonnet reads the conversation and drafts one long-running /goal condition.
// A card shows the draft next to the goal already set; Apply runs /goal, Edit fills /goal into
// the prompt to change it first, Cancel changes nothing. A goal already set is shown to Sonnet
// as context: the draft may refine it or replace it, and nothing changes until Apply.
import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Goal, MakeGoalCard } from '../types'
import { transcriptText } from './wrapup'

const PANE = 'makegoal'
const TITLE = 'Make goal'
const PANE_BG = 'rgb(20,20,20)'
const SIGNAL = 'suggestion'
const DIM = 'inactive'
const INK = 'inverseText'

const CLOSED: MakeGoalCard = { phase: 'closed', token: 0, isTruncated: false }

const card = atom({ plugin: 'quarterdeck-noslurm', key: 'makegoal-card' } as const, CLOSED, { shape: 'makegoal-card-1' })
// Owned by register.tsx (its /goal and ProposeGoal hooks); read here, and written once Apply's /goal ran.
const goal = atom({ plugin: 'quarterdeck-noslurm', key: 'goal' } as const, { tasks: {}, todos: [] } as Goal, { shape: 'goal-1' })

export const GOAL_SYSTEM = [
  'You read a Claude Code session transcript and write the one long-running goal the session is working toward, for the /goal command.',
  'The goal is the overall objective of the work, not the next step. It is concrete and checkable: it says what "done" looks like, so an agent can tell whether it has been met.',
  'Keep it to one sentence, at most 160 characters, with no preamble.',
  'If a current goal is given, write the goal for where the conversation stands now. It may refine the current goal or replace it with a different one; do not keep it just because it exists.',
  'If a hint is given, let it steer which work the goal covers.',
  'Answer with JSON only, no prose and no code fence: {"goal": "..."}.',
].join('\n')

// ---------- pure helpers (unit tested) ----------

/** The model prompt: transcript, the goal already set (if any) and the person's hint (if any). */
export function goalPrompt(transcript: string, current?: string, hint?: string): string {
  const parts = [`<transcript>\n${transcript}\n</transcript>`]
  if (current) parts.push(`<current_goal>\n${current}\n</current_goal>`)
  if (hint) parts.push(`<hint>\n${hint}\n</hint>`)
  parts.push('Write the goal.')
  return parts.join('\n\n')
}

/** Sonnet's JSON answer; throws with the reason when it is not the shape asked for or the goal is empty. */
export function parseGoal(reply: string): string {
  const body = reply.trim().replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, '')
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch (err) {
    throw new Error(`Sonnet did not answer JSON (${String(err)}): ${body.slice(0, 80)}`)
  }
  const text = (parsed as { goal?: unknown } | null)?.goal
  if (typeof text !== 'string') throw new Error(`Sonnet's JSON has no "goal" string: ${body.slice(0, 80)}`)
  const condition = text.replace(/\s+/g, ' ').trim()
  if (!condition) throw new Error('Sonnet drafted an empty goal')
  return condition
}

// ---------- actions ----------

function modelFailure(reply: { reason: string; status?: number | null; error?: unknown }) {
  return reply.reason === 'api-error' ? `api-error ${reply.status ?? '?'} ${String(reply.error)}` : reply.reason
}

async function fail($: EngineInterface, token: number, err: unknown) {
  const message = err instanceof Error ? err.message : String(err)
  $.ui.log(`quarterdeck make-goal: ${message}`)
  await update($, card, c => (c.token === token ? { ...c, phase: c.phase === 'closed' ? ('closed' as const) : ('ready' as const), error: message } : c))
  if ((await read($, card)).phase === 'closed') $.ui.toast(`Make goal failed: ${message}`)
}

/** Runs an action off a press; a failure lands in the card in red (a toast once the card is closed) and in the log. */
function act($: EngineInterface, run: (token: number) => Promise<void>) {
  void read($, card)
    .then(({ token }) => run(token).catch(err => fail($, token, err)))
    .catch(err => $.ui.log(`quarterdeck make-goal: ${String(err)}`))
}

async function draft($: EngineInterface, token: number) {
  const messages = await $.session.messages()
  if (!messages.some(m => m.role === 'user' && m.text.trim())) throw new Error('nothing said in this session yet; no goal to draft')
  const c = await read($, card)
  const { text, isTruncated } = transcriptText(messages)
  const reply = await $.model.complete({ model: 'sonnet', system: GOAL_SYSTEM, prompt: goalPrompt(text, c.current, c.hint), maxTokens: 400, timeoutMs: 120_000 })
  if (!reply.isAnswered) throw new Error(`Sonnet drafted no goal: ${modelFailure(reply)}`)
  const condition = parseGoal(reply.text)
  await update($, card, x => (x.token === token ? { ...x, phase: 'ready' as const, draft: condition, isTruncated, error: undefined } : x))
}

export async function openCard($: EngineInterface, hint: string): Promise<string> {
  const token = (await read($, card)).token + 1
  const current = (await read($, goal)).condition
  await update($, card, () => ({ ...CLOSED, phase: 'drafting' as const, token, current, hint: hint || undefined }))
  const opened = await $.ui.open({ id: PANE, title: TITLE, backgroundColor: PANE_BG, focus: true, closeOnEscape: true })
  if (!opened.isPlaced) {
    await update($, card, c => ({ ...c, phase: 'closed' as const }))
    return `Make-goal card not placed: ${opened.reason}`
  }
  void draft($, token).catch(err => fail($, token, err))
  return 'Make-goal card opened: Sonnet is drafting a goal from the session.'
}

async function closeCard($: EngineInterface) {
  await update($, card, c => ({ ...CLOSED, token: c.token }))
  await $.ui.close({ id: PANE })
}

async function apply($: EngineInterface, token: number) {
  const c = await read($, card)
  if (c.token !== token || !c.draft) return
  const condition = c.draft
  await closeCard($)
  // Not awaited from the press: /goal may start a turn of its own.
  $.clock.after(0, () => {
    $.command
      .run({ command: 'goal', args: condition })
      // A plugin's own command.run does not pass back through register.tsx's /goal hook: record it here.
      .then(() => update($, goal, g => ({ ...g, condition })))
      .then(() => $.ui.toast(`Goal set: ${condition}`))
      .catch(err => {
        $.ui.log(`quarterdeck make-goal: /goal failed: ${String(err)}`)
        $.ui.toast(`Make goal: /goal failed (${String(err)}); the goal was not changed.`)
      })
  })
}

async function edit($: EngineInterface, token: number) {
  const c = await read($, card)
  if (c.token !== token || !c.draft) return
  // A focused card would hold the keys: close it so the prompt takes the fill.
  await closeCard($)
  const filled = await $.prompt.fill({ text: `/goal ${c.draft}`, mode: 'replace' })
  if (!filled.isFilled) throw new Error(`could not fill the prompt with /goal (${filled.refusal ?? 'refused'})`)
  $.ui.toast('Make goal: /goal is in the prompt; edit it and press Enter.')
}

// ---------- hooks ----------

export const registerMakeGoal = (on: Parameters<Register>[0]) => {
  // Matched (register.tsx holds the one unmatched session.start); the card is for a person at the prompt.
  on('session.start', { isInteractive: true }, async ($, e, next) => {
    const started = await next(e)
    await $.command.register({
      name: 'make-goal',
      description: 'Draft a long-running /goal from this conversation, then apply, edit or cancel it',
      argumentHint: '[what the goal should focus on]',
    })
    return started
  })

  on('command.run', { command: 'make-goal' }, async ($, e) => ({ text: await openCard($, e.args.trim()) }))

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const c = await read($, card)
    const header = (tag: string, note?: string) => (
      <Text>
        <Text backgroundColor={SIGNAL} color={INK} bold>
          {` ${tag} `}
        </Text>
        <Text color={SIGNAL}> ▸▸ </Text>
        {note && <Text color={DIM}>{note}</Text>}
      </Text>
    )
    const draftNote = c.phase === 'drafting' ? 'Sonnet is reading the session…' : c.isTruncated ? 'read from the transcript tail' : undefined
    return (
      <Box flexDirection="column">
        {header('CURRENT')}
        {c.current ? <Text key="makegoal-current">{c.current}</Text> : <Text key="makegoal-current" color={DIM}>no /goal set</Text>}
        <Text> </Text>
        {header('DRAFT', draftNote)}
        {c.hint && <Text color={DIM}>hint: {c.hint}</Text>}
        {c.draft && <Text key="makegoal-draft">{c.draft}</Text>}
        <Text> </Text>
        {c.error && <Text color="error">✗ {c.error}</Text>}
        {c.phase !== 'drafting' && (
          <Box flexDirection="row" gap={1}>
            {c.draft && (
              <Button key="makegoal-apply" hotkey="a" variant="primary" onPress={() => act($, token => apply($, token))}>
                Apply
              </Button>
            )}
            {c.draft && (
              <Button key="makegoal-edit" hotkey="e" onPress={() => act($, token => edit($, token))}>
                Edit
              </Button>
            )}
            <Button key="makegoal-cancel" role="dismiss" onPress={() => act($, () => closeCard($))}>
              Cancel
            </Button>
          </Box>
        )}
      </Box>
    )
  })
}
