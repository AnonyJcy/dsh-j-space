/** Pure, bounded fold over durable DSH events. No IO, clocks, or mutable session singletons. */
import { z } from 'zod/v4'

export interface NativeEvent {
  seq: number
  type: string
  data: unknown
  surfaceOp?: unknown
  sourceEventSeqs?: readonly number[]
}

const seq = z.int().nonnegative()
const cursor = z.int().min(-1)
const id = z.string().min(1).max(256)
const version = z.int().positive()
const text = (limit: number) => z.string().max(limit).refine(s => s.trim().length > 0)
const sha256 = z.string().regex(/^[0-9a-f]{64}$/)
const file = z.strictObject({ path: text(4096), sha256, workspace: sha256 })
const task = z.strictObject({ id, version, goal: text(4096), next: z.string().max(240), closed: z.boolean() })
const evidence = {
  author: id, summary: text(320), files: z.array(file).max(8),
  toolSeqs: z.array(seq).max(8), tested: z.boolean(),
}
const checkpoint = z.strictObject({ ...evidence, id, task, next: task.shape.next })
const review = z.strictObject({
  ...evidence, checkpointId: id, checkpointSeq: seq, reviewer: id, runId: id.optional(),
  verdict: z.enum(['accepted', 'rejected', 'self_checked']),
})
export const receipt = z.discriminatedUnion('kind', [
  checkpoint.extend({ kind: z.literal('checkpoint') }),
  review.extend({ kind: z.literal('review') }),
])
export type Task = z.infer<typeof task>
export type Checkpoint = z.infer<typeof checkpoint>
export type Review = z.infer<typeof review>
export type FileEvidence = z.infer<typeof file>
export type TrustedReceipt = z.infer<typeof receipt>

const ownership = { taskId: id.optional(), version: version.optional() }
const execution = { callId: id, name: id, ...ownership, jobId: id.optional() }
const outcome = { status: z.enum(['pending', 'success', 'failed', 'unknown']), exitCode: z.int().optional() }
const pending = z.strictObject({
  ...execution, seq, turn: seq, step: seq, testCommand: z.boolean(), background: z.boolean(),
})
const tool = z.strictObject({ ...execution, ...outcome, seq, testCandidate: z.boolean(), tested: z.boolean() })
const job = z.strictObject({ ...outcome, id, callId: id, testCommand: z.boolean(), seq })
const compaction = z.strictObject({ id, start: seq, summary: seq.optional(), replaced: z.boolean() })
const autoCheckpoint = z.strictObject({
  seq, taskId: id, version, reason: z.enum(['goal', 'tool', 'compaction', 'turn', 'checkpoint', 'review']),
})
export type ToolRecord = z.infer<typeof tool>
type PendingCall = z.infer<typeof pending>
type Job = z.infer<typeof job>
type Outcome = Pick<ToolRecord, 'status' | 'exitCode'>

// A checkpoint cache is disposable. Reject corrupt or incompatible shapes rather than coercing them.
const maxTools = 64
const maxReports = 16
const maxJobs = 32
export const stateSchema = z.strictObject({
  sessionId: id, lastSeq: cursor, task: task.optional(),
  pending: z.array(pending).max(maxTools), tools: z.array(tool).max(maxTools), jobs: z.array(job).max(maxJobs),
  checkpoints: z.array(checkpoint.extend({ seq, stale: z.boolean() })).max(maxReports),
  reviews: z.array(review.extend({ seq, stale: z.boolean() })).max(maxReports),
  autoCheckpoint: autoCheckpoint.optional(),
  compactionSeq: cursor, compacting: compaction.optional(), recentCompactions: z.array(id).max(16),
}).refine(s => s.compactionSeq <= s.lastSeq
  && s.checkpoints.every(c => c.author === s.sessionId && c.seq <= s.lastSeq && c.task.next === c.next)
  && s.reviews.every(r => r.reviewer === s.sessionId && r.seq <= s.lastSeq && validReviewer(r))
  && s.tools.every(t => t.seq <= s.lastSeq && (!t.tested || t.status === 'success')))
export type NativeState = z.infer<typeof stateSchema>

export function createState(sessionId: string): NativeState {
  return {
    sessionId, lastSeq: -1, compactionSeq: -1, recentCompactions: [],
    pending: [], tools: [], jobs: [], checkpoints: [], reviews: [],
  }
}

function object(data: unknown): Record<string, unknown> {
  return data && typeof data === 'object' && !Array.isArray(data) ? data as Record<string, unknown> : {}
}

function validId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 256
}

function num(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function append<T>(items: T[], item: T, limit: number): T[] {
  return [...items.slice(1 - limit), item]
}

function sameTask(a?: Task, b?: Task): boolean {
  return a?.id === b?.id && a?.version === b?.version
}

function withAuto(state: NativeState, reason: NonNullable<NativeState['autoCheckpoint']>['reason']): NativeState {
  if (!state.task || state.task.closed) return state
  return { ...state, autoCheckpoint: { seq: state.lastSeq, taskId: state.task.id, version: state.task.version, reason } }
}

function changeTask(state: NativeState, next: Task): NativeState {
  if (sameTask(state.task, next)) return { ...state, task: next }
  const { autoCheckpoint: _, ...base } = state
  return {
    ...base, task: next,
    // Pre-task results can only belong to the first explicit task, not later tasks in this session.
    tools: state.task ? state.tools : state.tools.map(t => ({ ...t, taskId: next.id, version: next.version })),
    checkpoints: state.checkpoints.map(c => ({ ...c, stale: true })),
    reviews: state.reviews.map(r => ({ ...r, stale: true })),
  }
}

function goalChange(state: NativeState, event: NativeEvent): NativeState {
  const d = object(event.data)
  if (d.kind !== 'goal/change' || d.version !== 1) return state
  const clear = d.operation === 'clear'
  const g = object(clear ? d.cleared : d.goal)
  if (!validId(g.id) || !num(g.revision) || !g.revision) return state
  const old = state.task
  if (old?.id === g.id && old.version >= g.revision) return state
  if (clear && old?.id !== g.id) return state
  if (!clear && (typeof g.objective !== 'string' || !g.objective.trim()
    || !['active', 'paused', 'blocked', 'complete'].includes(String(g.phase)))) return state
  const next: Task = {
    id: g.id, version: g.revision, goal: clear ? old!.goal : (g.objective as string).trim().slice(0, 4096),
    next: '', closed: clear || g.phase === 'complete',
  }
  return withAuto(changeTask({ ...state, lastSeq: event.seq }, next), 'goal')
}

// Only a single test runner invocation qualifies. A generic success, shell pipeline,
// background acknowledgement or command merely printing a test-looking line is not a test.
function testCommand(command: unknown): boolean {
  if (typeof command !== 'string' || !/^[\w./:= @+,-]+$/.test(command)) return false
  const value = command.trim()
  return /^(?:(?:npm|pnpm|yarn|bun) (?:run )?test(?::[\w.-]+)?|(?:(?:npx|pnpm exec) )?vitest run|(?:npx )?jest|(?:python[\d.]* -m )?pytest|python[\d.]* -m unittest|node --test|go test|cargo test)(?: |$)/.test(value)
    && !/(?:^| )(-h|--help|--version|--listTests|--dry-run|--collect-only|--passWithNoTests)(?: |$)/.test(value)
}

function startCall(state: NativeState, event: NativeEvent): NativeState {
  const d = object(event.data)
  if (!validId(d.callId) || !validId(d.name) || !num(d.turn) || !num(d.step)) return state
  const shell = d.name === 'bash' || d.name === 'pwsh'
  let args: Record<string, unknown> = {}
  if ((shell || d.name === 'job_output') && typeof d.arguments === 'string' && d.arguments.length <= 65536) {
    try { args = object(JSON.parse(d.arguments)) } catch { /* invalid arguments never qualify as tests */ }
  }
  const call: PendingCall = {
    seq: event.seq, callId: d.callId, name: d.name, turn: d.turn, step: d.step,
    testCommand: shell && testCommand(args.command), background: shell && args.run_in_background === true,
    ...(d.name === 'job_output' && validId(args.job_id) ? { jobId: args.job_id } : {}),
    ...(state.task ? { taskId: state.task.id, version: state.task.version } : {}),
  }
  return { ...state, lastSeq: event.seq, pending: append(state.pending, call, maxTools) }
}

function completed(code: string): Outcome {
  const exitCode = Number(code)
  return Number.isSafeInteger(exitCode) ? { status: exitCode === 0 ? 'success' : 'failed', exitCode } : { status: 'unknown' }
}

function terminal(status: unknown, detail: unknown): Outcome {
  if (status === 'failed' || status === 'killed') return { status: 'failed' }
  if (status === 'running' || status === 'stopping') return { status: 'pending' }
  const code = typeof detail === 'string' && /^exit code: (-?\d+)$/.exec(detail)
  return status === 'completed' && code ? completed(code[1]) : { status: 'unknown' }
}

function jobEvent(state: NativeState, event: NativeEvent): NativeState {
  const d = object(event.data)
  if (d.owner !== state.sessionId || !validId(d.jobId)) return state
  const previous = state.jobs.find(j => j.id === d.jobId)
  const callId = object(d.toolCall).callId ?? previous?.callId
  if (!validId(callId) || (previous && previous.callId !== callId)) return state
  const call = state.pending.find(c => c.callId === callId)
  if (!previous && !call) return state
  const registered = event.type === 'job/registered'
  if (previous && (registered || previous.status !== 'pending')) return state
  const result: Outcome = registered ? { status: 'pending' }
    : d.producerReported === false ? { status: 'failed' } : terminal(d.status, d.detail)
  const item: Job = {
    id: d.jobId, callId, seq: event.seq, testCommand: previous?.testCommand ?? call?.testCommand ?? false, ...result,
  }
  const jobs = append(state.jobs.filter(j => j.id !== item.id), item, maxJobs)
  const tools = state.tools.map(t => t.jobId === item.id && t.callId === callId && t.status === 'pending'
    ? { ...t, ...result, tested: result.status === 'success' && item.testCommand } : t)
  return withAuto({ ...state, lastSeq: event.seq, jobs, tools }, 'tool')
}

function classify(call: PendingCall, message: Record<string, unknown>, jobs: Job[]): Outcome & { jobId?: string } {
  if (message.isError !== false) return { status: 'failed' }
  if (!['bash', 'pwsh', 'job_output'].includes(call.name)) return { status: 'success' }
  // Foreground shell values do not survive in rendered tool text. Only trust
  // job records committed by DSH or the live result paired by outcomes.ts.
  if (call.name === 'job_output') {
    const job = jobs.find(j => j.id === call.jobId)
    return job ? { status: job.status, jobId: job.id, ...(job.exitCode !== undefined ? { exitCode: job.exitCode } : {}) } : { status: 'unknown' }
  }
  const pendingJob = jobs.find(j => j.callId === call.callId && j.seq > call.seq)
  if (pendingJob) {
    const { status, exitCode, id } = pendingJob
    return { status, jobId: id, ...(exitCode !== undefined ? { exitCode } : {}) }
  }
  return { status: call.background ? 'pending' : 'unknown' }
}

function validReviewer(r: Review): boolean {
  return r.author === r.reviewer ? r.verdict !== 'accepted' : !!r.runId && r.verdict !== 'self_checked'
}

function record(state: NativeState, value: TrustedReceipt): NativeState {
  const refs = value.toolSeqs.map(n => state.tools.find(t => t.seq === n))
  if (refs.some(t => !t || t.status === 'failed' || t.status === 'pending' || t.taskId !== state.task?.id || t.version !== state.task?.version)) return state
  // Persist the original validated receipt. The reader rechecks live-only
  // dependencies and invalidates the result when they can no longer be proved.
  const tested = value.tested && refs.some(t => t?.testCandidate)
  const seq = state.lastSeq
  if (value.kind === 'checkpoint') {
    const { kind: _, ...data } = value
    const current = state.task
    if (data.author !== state.sessionId || data.task.next !== data.next) return state
    if (current && !current.closed && (!sameTask(current, data.task) || current.goal !== data.task.goal)) return state
    if (current?.closed && (current.id === data.task.id || refs.length)) return state
    const next = changeTask(state, data.task)
    const checkpoints = next.checkpoints.map(c => c.task.id === data.task.id ? { ...c, stale: true } : c)
    const reviews = next.reviews.map(r => r.author === data.author ? { ...r, stale: true } : r)
    return withAuto({
      ...next, checkpoints: append(checkpoints, { ...data, seq, tested, stale: false }, maxReports), reviews,
    }, 'checkpoint')
  }
  const { kind: _, ...data } = value
  if (data.reviewer !== state.sessionId || !validReviewer(data)) return state
  if (data.author === state.sessionId && !state.checkpoints.some(c => !c.stale && c.id === data.checkpointId && c.seq === data.checkpointSeq)) return state
  const reviews = state.reviews.map(r => r.author === data.author && r.checkpointId === data.checkpointId ? { ...r, stale: true } : r)
  return withAuto({ ...state, reviews: append(reviews, { ...data, seq, tested, stale: false }, maxReports) }, 'review')
}

function finishCall(state: NativeState, event: NativeEvent): NativeState {
  if (event.surfaceOp !== 'append') return state // pruning replaces a prior result, not a new execution
  const d = object(event.data)
  const message = object(d.message)
  const source = object(message.source)
  if (source.kind !== 'tool' || source.callId !== message.toolCallId) return state
  const call = state.pending.find(c => c.callId === source.callId && c.turn === d.turn && c.step === d.step
    && event.sourceEventSeqs?.includes(c.seq))
  if (!call) return state
  const { name, callId, taskId, version } = call
  const result: ReturnType<typeof classify> = d.error != null ? { status: 'failed' } : classify(call, message, state.jobs)
  const item: ToolRecord = {
    name, callId, seq: event.seq, ...result, testCandidate: call.testCommand, tested: call.testCommand && result.status === 'success',
    ...(taskId ? { taskId, version } : {}),
  }
  const next = withAuto({
    ...state, lastSeq: event.seq, pending: state.pending.filter(c => c !== call),
    tools: append(state.tools, item, maxTools),
  }, 'tool')
  if (item.status !== 'success' || (name !== 'jspace_checkpoint' && name !== 'jspace_review')) return next
  // Never interpret stdout, model text, call arguments or another tool's meta as a receipt.
  const parsed = receipt.safeParse(object(d.meta).jspace)
  if (!parsed.success || `jspace_${parsed.data.kind}` !== name || taskId !== state.task?.id || version !== state.task?.version) return next
  return record(next, parsed.data)
}

function foldCompaction(state: NativeState, event: NativeEvent): NativeState {
  const { type, seq } = event
  const d = object(event.data)
  const active = state.compacting
  if (type === 'user/message') {
    // DSH 0.4 can quote prior turns inside a checkpoint. Only its own
    // typed source and event links identify a replacement, never the text.
    const source = object(d.source)
    if (!active || active.summary === undefined || source.kind !== 'compact-checkpoint'
      || source.compactionId !== active.id || object(event.surfaceOp).op !== 'replace'
      || !event.sourceEventSeqs?.includes(active.start)
      || !event.sourceEventSeqs.includes(active.summary)) return state
    return { ...state, lastSeq: seq, compacting: { ...active, replaced: true } }
  }
  const id = d.compactionId
  if (!validId(id) || state.recentCompactions.includes(id)) return state
  if (type === 'compaction/start') return { ...state, lastSeq: seq, compacting: { id, start: seq, replaced: false } }
  if (!active || active.id !== id) return state
  if (type === 'compaction/summary') return { ...state, lastSeq: seq, compacting: { ...active, summary: seq, replaced: false } }
  const { compacting: _, ...rest } = state
  const next = { ...rest, lastSeq: seq, recentCompactions: append(state.recentCompactions, id, 16) }
  return active.replaced && d.error === undefined ? withAuto({ ...next, compactionSeq: seq }, 'compaction') : next
}

export function reduceEvent(state: NativeState, event: NativeEvent): NativeState {
  if (!num(event.seq) || event.seq <= state.lastSeq) return state
  switch (event.type) {
    case 'session/end-seed': {
      if (object(event.data).inherited === true) return { ...createState(state.sessionId), lastSeq: event.seq }
      if (!state.compacting) return state
      const { compacting: _, ...rest } = state
      return { ...rest, lastSeq: event.seq }
    }
    case 'goal/change': return goalChange(state, event)
    case 'tool/call': return startCall(state, event)
    case 'tool/result': return finishCall(state, event)
    case 'job/registered':
    case 'job/settled': return jobEvent(state, event)
    case 'compaction/start':
    case 'compaction/summary':
    case 'user/message':
    case 'compaction/end': return foldCompaction(state, event)
    case 'turn/end': return state.task && !state.task.closed ? withAuto({ ...state, lastSeq: event.seq }, 'turn') : state
    default: return state
  }
}

export function projectState(sessionId: string, events: Iterable<NativeEvent>): NativeState {
  let state = createState(sessionId)
  for (const event of events) state = reduceEvent(state, event)
  return state
}

/** Compact references only. No raw tool output, command line, file contents or stale verdicts. */
export function recoverySnapshot(state: NativeState): string {
  const current = state.task
  if (!current || current.closed) return ''
  const latest = state.checkpoints.findLast(c => sameTask(current, c.task))
  const recent = state.tools.filter(t => t.taskId === current.id && t.version === current.version && !t.name.startsWith('jspace_'))
  // Keep the latest successful test addressable even after several follow-up reads.
  const lastTest = recent.findLast(t => t.tested && t.status === 'success')
  const tools = recent.slice(-6)
  if (lastTest && !tools.includes(lastTest)) tools[0] = lastTest
  const reviews = state.reviews.filter(r => !r.stale).slice(-3)
  const summary = latest?.summary
  return JSON.stringify({
    goal: current.goal.slice(0, 320), version: current.version,
    ...(latest?.stale ? { stale: true } : { next: current.next, checkpointId: latest?.id,
      summary: summary === current.goal || summary === current.next ? undefined : summary }),
    tools: tools.length ? tools.map(t => ({ seq: t.seq, name: t.name.slice(0, 48), status: t.status, tested: t.tested || undefined })) : undefined,
    reviews: reviews.length ? reviews.map(r => ({ seq: r.seq, verdict: r.verdict })) : undefined,
  })
}
