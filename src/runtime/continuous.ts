import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-goal'
import type { MessageId, UserMessage } from '@deepseek-ai/dsh-llm'
import type { Settings } from './settings.ts'

type Mode = Settings['continuousMode']

declare module '@deepseek-ai/dsh-llm/types' {
  interface MessageSourceMap {
    'j-space-mode': { kind: 'j-space-mode' }
  }
}

const review = 'For this goal only: match requested outcomes to current evidence. Save verified milestones with jspace_checkpoint. Before completion, seek independent read-only review for high-impact or disputed work. Retest material fixes; report gaps, never claim unsupported acceptance.'

export function selectMode(messages: UserMessage[], fallback: Mode, tags = true) {
  const human = messages.filter(m => m.source.kind === 'user')
  if (human.length !== 1 || messages.some(m => m.source.kind === 'goal')) return
  const blocks = human[0].content.filter(b => b.type === 'text')
  if (fallback === 'standard' && !blocks[0]?.text.trimStart().startsWith('[')) return
  const text = blocks.map(b => b.text).join('\n').trim()
  const tag = tags ? /^\[(standard|auto|continuous|标准|自动|持续)\](?:\s+|$)/iu.exec(text) : null
  const key = tag?.[1].toLowerCase()
  const mode = key === '持续' ? 'continuous' : key === '自动' ? 'auto' : key === '标准' ? 'standard' : key ?? fallback
  const objective = text.slice(tag?.[0].length ?? 0).trim()
  if (!objective || mode === 'standard') return
  return { mode, objective }
}

export function registerContinuous(ctx: Context, { continuousMode: fallback, goalGuidance, modeTags }: Settings) {
  const modes = modeTags || fallback !== 'standard'
  if (!goalGuidance && !modes) return
  // Match a live, admitted step only. Never create a goal from replay, a
  // rejected proposal, a child prompt, or a synthetic continuation message.
  const pending = new WeakMap<Agent, { id: MessageId; objective: string; signal: AbortSignal }>()
  let mounted = true
  ctx.effect(() => () => { mounted = false })
  ctx.on('agent/pre-step', async ({ agent, signal }, next) => {
    const decision = await next()
    if (decision.kind !== 'enter' || signal.aborted || agent.session.header.origin === 'subagent') return decision
    // DSH owns admission and round numbering. Keep its reserved message intact.
    if (goalGuidance && decision.messages.some(m => m.source.kind === 'goal' && m.source.round === 1)) {
      const hint: UserMessage = { id: randomUUID() as MessageId, role: 'user', source: { kind: 'j-space-mode' },
        content: [{ type: 'text', text: `[J-Space] ${review}` }] }
      return { ...decision, messages: [...decision.messages, hint] }
    }
    if (!modes) return decision
    const request = selectMode(decision.messages, fallback, modeTags)
    if (!request) return decision
    const goals = ctx.get('goals')
    const current = goals?.get(agent)
    if (current && current.phase !== 'complete') return decision
    const id = randomUUID() as MessageId
    const auto = request.mode === 'auto'
    if (goals && !auto) pending.set(agent, { id, objective: request.objective, signal })
    const instruction = !goals ? 'Goal service unavailable. Work normally without automatic continuation.'
      : auto ? 'Auto: use create_goal for substantial multi-turn work only. Otherwise answer normally.'
      : 'Continuous: check get_goal for the native goal being started for this request. Do not duplicate it. If absent, report that continuation is unavailable.'
    const hint: UserMessage = { id, role: 'user', source: { kind: 'j-space-mode' },
      content: [{ type: 'text', text: `[J-Space] ${instruction}` }] }
    return { ...decision, messages: [...decision.messages, hint] }
  })
  if (!modeTags && fallback !== 'continuous') return
  ctx.on('session/event', (session, event) => {
    if (event.type !== 'user/message' || event.data.source.kind !== 'j-space-mode') return
    const agent = ctx.agents.get(session.id)
    if (!agent || agent.session !== session) return
    const start = pending.get(agent)
    if (!start || start.id !== event.data.id) return
    pending.delete(agent)
    // Goal creation appends to this same log; never append reentrantly.
    queueMicrotask(() => {
      if (!mounted || start.signal.aborted || ctx.agents.get(session.id) !== agent) return
      try {
        const goals = ctx.get('goals')
        const current = goals?.get(agent)
        if (goals && (!current || current.phase === 'complete')) {
          goals.create(agent, { objective: start.objective })
        }
      } catch { ctx.logger.warn('J-Space: could not start continuous mode; check /goal.') }
    })
  })
}
