import { randomBytes } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import { z } from 'zod'
import { hashEvidence, MAX_FILES, revalidateEvidence } from './evidence.ts'
import type { NativeState, TrustedReceipt } from './state.ts'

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
  description: 'Up to 8 successful tool result seqs from this session’s jspace_status.',
}
const summarySchema = { type: 'string', description: 'Concise observation and scope, <=320 characters. Omit secrets and raw logs.' }
const output: ToolDefinition['output'] = {
  schema: { type: 'object', properties: { jspace: { type: 'object' } }, required: ['jspace'], additionalProperties: false },
  render: (_, value) => [{ type: 'text', text: JSON.stringify(value) }],
  // DSH persists presentation metadata, not the execution-only value. A
  // rejected, aborted or uncommitted call must never update the projection.
  presentationMeta: (_, value) => value,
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

  ctx.tools.register({
    name: 'jspace_status',
    description: 'Inspect the current task, recent tool receipts, child runs and latest checkpoint/review freshness.',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: {
      schema: { type: 'object' },
      render: (_, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(input, exec) {
      parse(z.strictObject({}), input)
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
      const tools = state.tools.slice(-16).map(({ seq, name, status, tested }) => ({ seq, name, status, tested }))
      return { task: state.task ?? null, strictReview: options.strictReview, tools, checkpoints, reviews, children }
    },
  })

  ctx.tools.register({
    name: 'jspace_checkpoint',
    description: 'Record progress and evidence for recovery. A checkpoint is not an approval.',
    parameters: {
      type: 'object', additionalProperties: false, required: ['summary', 'next'],
      properties: {
        summary: summarySchema,
        next: { type: 'string', description: 'Next action or remaining limits, <=240 characters.' },
        goal: { type: 'string', description: 'New task only, <=320 characters. Defaults to summary.' },
        close: { type: 'boolean', description: 'End this task’s recovery reminders; not an acceptance.' },
        files: { type: 'array', items: { type: 'string' }, description: 'Up to 8 workspace-relative files, / separators, <=1 MiB each.' },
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
    description: 'Review a current checkpoint. Accept only a completed child’s report with rechecked files. Self-checks never grant independent approval.',
    parameters: {
      type: 'object', additionalProperties: false, required: ['checkpointId', 'verdict', 'summary'],
      properties: {
        checkpointId: { type: 'string', description: 'Latest checkpoint ID from jspace_status.' },
        runId: { type: 'string', description: 'Completed child run from jspace_status. Omit for your own checkpoint.' },
        verdict: { type: 'string', enum: ['self_checked', 'accepted', 'rejected'] },
        summary: summarySchema,
        toolSeqs: { ...seqSchema, description: `${seqSchema.description} Strict acceptance requires a successful test after the child finished.` },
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
