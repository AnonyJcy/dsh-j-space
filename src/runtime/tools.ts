import { randomBytes } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import { z } from 'zod'
import { hashEvidence, MAX_FILES, revalidateEvidence } from './evidence.ts'
import { receipt, type NativeState, type TrustedReceipt } from './state.ts'

interface ChildRun {
  runId: string
  id: string
  parentSessionId: string
  stopReason?: string
  parentSeqAtEnd?: number
  state?: NativeState
}

interface NativeToolOptions {
  strictReview: boolean
  childRun?: (agent: Agent, runId: string) => ChildRun | undefined
  childRuns?: (agent: Agent) => Pick<ChildRun, 'id' | 'runId' | 'stopReason'>[]
}

const note = (length: number) => z.string().trim().min(1).max(length)
const toolSeqs = z.array(z.number().int().nonnegative()).max(8).optional()
const statusInput = z.strictObject({ full: z.boolean().optional() })
const checkpointInput = z.strictObject({
  summary: note(320), next: note(240), goal: note(320).optional(), close: z.boolean().optional(),
  files: z.array(note(240)).max(MAX_FILES).optional(), toolSeqs,
})
const reviewInput = z.strictObject({
  checkpointId: note(128), summary: note(320), runId: note(128).optional(),
  verdict: z.enum(['self_checked', 'accepted', 'rejected']), toolSeqs,
})

// DSH exposes a restricted JSON Schema dialect. Enforce size and content
// bounds separately at execution, without leaking argument values in errors.
function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input)
  if (!parsed.success) {
    const keys = parsed.error.issues.map(i => i.path.join('.') || 'arguments')
    throw new Error(`Invalid J-Space input: ${keys.slice(0, 4).join(', ')}.`)
  }
  return parsed.data
}

const seqSchema = {
  type: 'array', items: { type: 'integer' },
  description: '≤8 success seqs from jspace_status.',
}
const summarySchema = { type: 'string', description: '≤320 chars; no secrets/logs.' }
const output: ToolDefinition['output'] = {
  schema: { type: 'object', properties: { jspace: { type: 'object' } }, required: ['jspace'], additionalProperties: false },
  render: (_, value) => {
    // The model already sent the summary, paths and next action. Keep hashes
    // and the full task in committed metadata, not in every subsequent prompt.
    const { jspace: r } = value as { jspace: TrustedReceipt }
    const jspace = r.kind === 'checkpoint'
      ? { id: r.id, tested: r.tested, files: r.files.length, closed: r.task.closed }
      : { checkpointId: r.checkpointId, verdict: r.verdict, tested: r.tested }
    return [{ type: 'text', text: JSON.stringify({ jspace }) }]
  },
  // DSH persists presentation metadata, not the execution-only value. A
  // rejected, aborted or uncommitted call must never update the projection.
  presentationMeta: (_, value) => value,
}

// Replay only committed receipts; never label a requested verdict as granted.
function receiptView(kind: TrustedReceipt['kind']): NonNullable<ToolDefinition['presentResult']> {
  return (_, result) => {
    if (result.isError) return undefined
    const meta = result.meta
    const parsed = receipt.safeParse(meta && typeof meta === 'object' && 'jspace' in meta ? meta.jspace : undefined)
    if (!parsed.success || parsed.data.kind !== kind) return undefined
    const r = parsed.data
    const title = r.kind === 'checkpoint'
      ? `J-Space · ${r.task.closed ? '结束恢复' : '保存检查点'} · ${r.files.length} 个文件`
      : `J-Space · ${{ self_checked: '自查', accepted: '独立验收通过', rejected: '复核未通过' }[r.verdict]}`
    return { card: 'generic', title, content: [{ type: 'text', text: [r.summary,
      ...(r.kind === 'checkpoint' && !r.task.closed ? [`下一步：${r.next}`] : []),
      r.tested ? '已关联成功测试回执' : '未关联成功测试回执',
    ].join('\n') }] }
  }
}

function verifiedTools(state: NativeState, seqs: number[] = []) {
  if (new Set(seqs).size !== seqs.length) throw new Error('Duplicate tool receipt.')
  const records = seqs.map(seq => {
    const record = state.tools.find(item => item.seq === seq)
    if (!record || record.status !== 'success' || (record.exitCode !== undefined && record.exitCode !== 0)
      || (record.taskId !== undefined && (state.task?.closed || record.taskId !== state.task?.id || record.version !== state.task.version))) {
      throw new Error(`Tool result ${seq} is missing, unsuccessful, pending or from a different task.`)
    }
    return record
  })
  return { toolSeqs: seqs, tested: records.some(r => r.tested === true), records }
}

/** Register only on the owning Native preset scope. State is log-derived;
 * these tools deliberately never edit the projection or append custom events. */
export function registerNativeTools(
  ctx: Context, getState: (agent: Agent) => NativeState, options: NativeToolOptions,
) {
  function current(exec: ToolRunContext) {
    exec.signal.throwIfAborted()
    const agent = exec.agent
    if (!agent || agent.id !== agent.session.id || exec.host) throw new Error('A local DSH Agent is required.')
    const state = getState(agent)
    if (state.sessionId !== agent.session.id) throw new Error('Session identity mismatch.')
    return { agent, state }
  }

  // Cache only a comparison baseline, never a substitute for live evidence.
  // A new Agent (resume/fork) or plugin instance always starts with a full reply.
  const statusBase = new WeakMap<Agent, { turn: number; callSeq: number; callId: string; json: string }>()
  ctx.tools.register({
    name: 'jspace_status',
    description: 'Task, receipts, children and evidence freshness.',
    parameters: { type: 'object', properties: { full: { type: 'boolean', description: 'Bypass unchanged-state shorthand.' } }, additionalProperties: false },
    presentCall: () => ({ card: 'generic', kind: 'read', title: 'J-Space · 核对任务与证据' }),
    output: {
      schema: { type: 'object' },
      render: (_, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(input, exec) {
      const { full } = parse(statusInput, input)
      const { agent, state } = current(exec)
      const checkpoints = []
      for (const cp of state.checkpoints.slice(-2)) {
        const stale = cp.stale || !await revalidateEvidence(ctx, agent, cp.files, exec.signal)
        checkpoints.push({ id: cp.id, seq: cp.seq, summary: cp.summary, files: cp.files.map(f => f.path),
          toolSeqs: cp.toolSeqs, stale, tested: !stale && cp.tested })
      }
      const reviews = []
      for (const review of state.reviews.slice(-2)) {
        const stale = review.stale || !await revalidateEvidence(ctx, agent, review.files, exec.signal)
        reviews.push({ checkpointId: review.checkpointId, seq: review.seq, verdict: review.verdict, stale,
          author: review.author, reviewer: review.reviewer, tested: !stale && review.tested })
      }
      const children = (options.childRuns?.(agent) ?? []).slice(-8).map(({ id, runId, stopReason }) => {
        const run = options.childRun?.(agent, runId)
        const latest = run?.state?.checkpoints.at(-1)
        return { id, runId, stopReason: stopReason ?? 'pending',
          ...(run?.parentSessionId === agent.id && latest?.author === id ? { checkpointId: latest.id } : {}) }
      })
      const tools = state.tools.filter(t => !t.name.startsWith('jspace_')).slice(-16)
        .map(({ seq, name, status, tested }) => ({ seq, name, status, tested }))
      const reply = { task: state.task ?? null, strictReview: options.strictReview, tools, checkpoints, reviews, children }
      const call = state.pending.find(c => c.name === 'jspace_status' && c.callId === exec.callId)
      if (!call || exec.parent || state.compacting) return reply

      const json = JSON.stringify(reply)
      const base = statusBase.get(agent)
      if (!full && base && base.turn === call.turn && base.callSeq > state.compactionSeq && base.json === json) {
        // Reference only a committed full reply, never an in-flight call or another delta.
        const prior = state.tools.find(t => t.name === call.name && t.callId === base.callId
          && t.seq > base.callSeq && t.seq < call.seq && t.status === 'success')
        // Pruning can replace a tool result without completing a compaction.
        // Do not point the model to a missing or transformed reply.
        const visible = prior && agent.session.surface.nodes.findLast(seq => seq === prior.seq)
        const event = visible === undefined ? undefined : agent.session.eventAt(visible)
        if (event?.type === 'tool/result' && event.data.turn === call.turn) {
          const blocks = event.data.message.content
          if (blocks.length === 1 && blocks[0].type === 'text' && blocks[0].text === json) {
            return { unchangedSinceSeq: event.seq, refresh: 'full:true' }
          }
        }
      }
      statusBase.set(agent, { turn: call.turn, callSeq: call.seq, callId: call.callId, json })
      return reply
    },
  })

  ctx.tools.register({
    name: 'jspace_checkpoint',
    presentCall: () => ({ card: 'generic', kind: 'other', title: 'J-Space · 记录检查点' }),
    presentResult: receiptView('checkpoint'),
    description: 'Save a milestone for recovery, not approval.',
    parameters: {
      type: 'object', additionalProperties: false, required: ['summary', 'next'],
      properties: {
        summary: summarySchema,
        next: { type: 'string', description: 'Next step, ≤240 chars.' },
        goal: { type: 'string', description: 'New task only; defaults to summary.' },
        close: { type: 'boolean', description: 'Stop recovery.' },
        files: { type: 'array', items: { type: 'string' }, description: '≤8 workspace-relative paths (/), ≤1 MiB each.' },
        toolSeqs: seqSchema,
      },
    },
    output,
    async execute(input, exec) {
      const args = parse(checkpointInput, input)
      const { agent, state } = current(exec)
      const prior = state.task?.closed ? undefined : state.task
      if (prior && args.goal !== undefined && args.goal !== prior.goal) throw new Error('Close the current task before changing its goal.')
      const files = await hashEvidence(ctx, agent, args.files ?? [], exec.signal)
      const latest = current(exec).state
      if (state.task?.id !== latest.task?.id || state.task?.version !== latest.task?.version || state.task?.closed !== latest.task?.closed) {
        throw new Error('Task changed while collecting evidence; retry.')
      }
      const { toolSeqs, tested } = verifiedTools(latest, args.toolSeqs)
      const id = randomBytes(12).toString('hex')
      const task = { id: prior?.id ?? id, version: prior?.version ?? 1, goal: prior?.goal ?? args.goal ?? args.summary,
        next: args.next, closed: args.close ?? false }
      const jspace: TrustedReceipt = { kind: 'checkpoint', id, task, summary: args.summary, next: args.next,
        author: agent.session.id, files, tested, toolSeqs }
      return { jspace }
    },
  })

  ctx.tools.register({
    name: 'jspace_review',
    presentCall: () => ({ card: 'generic', kind: 'other', title: 'J-Space · 复核检查点' }),
    presentResult: receiptView('review'),
    description: 'Self-check own work; accept only completed child work with revalidated files.',
    parameters: {
      type: 'object', additionalProperties: false, required: ['checkpointId', 'verdict', 'summary'],
      properties: {
        checkpointId: { type: 'string', description: 'Latest checkpoint ID.' },
        runId: { type: 'string', description: 'Child only; see jspace_status.' },
        verdict: { type: 'string', enum: ['self_checked', 'accepted', 'rejected'] },
        summary: summarySchema,
        toolSeqs: { ...seqSchema, description: `${seqSchema.description} Strict: parent test after child completion.` },
      },
    },
    output,
    async execute(input, exec) {
      const args = parse(reviewInput, input)
      const { agent, state } = current(exec)
      const reviewer = agent.session.id
      function subject() {
        if (!args.runId) return { author: reviewer, source: getState(agent), after: undefined }
        const run = options.childRun?.(agent, args.runId)
        if (!run?.state || run.runId !== args.runId || run.id === reviewer || run.parentSessionId !== reviewer
          || run.stopReason !== 'completed' || run.state.sessionId !== run.id) {
          throw new Error('No verified completed child run with a report for this parent.')
        }
        return { author: run.id, source: run.state, after: run.parentSeqAtEnd }
      }
      const { author, source, after } = subject()
      const cp = source.checkpoints.at(-1)
      if (!cp || cp.author !== author || cp.id !== args.checkpointId || cp.stale
        || cp.task.id !== source.task?.id || cp.task.version !== source.task.version) {
        throw new Error('Checkpoint is missing, superseded or stale.')
      }
      if (args.verdict === 'self_checked' && author !== reviewer) throw new Error('Only the author can record a self-check.')
      if (args.verdict === 'accepted' && (author === reviewer || !cp.files.length)) {
        throw new Error('Independent acceptance requires a different author and file evidence.')
      }
      if (!await revalidateEvidence(ctx, agent, cp.files, exec.signal)) throw new Error('Evidence is stale or unavailable.')
      // Hashing yielded: reject a replaced child activation or task, and use
      // only the reviewer’s own most recent trusted tool receipts.
      const latest = current(exec).state
      const fresh = subject()
      const report = fresh.source.checkpoints.at(-1)
      if (fresh.author !== author || report?.seq !== cp.seq || report.id !== cp.id || report.stale
        || latest.task?.id !== state.task?.id || latest.task?.version !== state.task?.version) {
        throw new Error('Review target changed; retry.')
      }
      const { toolSeqs, tested, records } = verifiedTools(latest, args.toolSeqs)
      if (options.strictReview && args.verdict === 'accepted'
        && (after === undefined || !records.some(r => r.tested && r.seq >= after))) {
        throw new Error('Strict review needs a successful parent test receipt after the child finished.')
      }
      const jspace: TrustedReceipt = { kind: 'review', checkpointId: cp.id, checkpointSeq: cp.seq, author,
        reviewer, verdict: args.verdict, summary: args.summary, files: cp.files, tested, toolSeqs,
        ...(args.runId ? { runId: args.runId } : {}) }
      return { jspace }
    },
  })
}
