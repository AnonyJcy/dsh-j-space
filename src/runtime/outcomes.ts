import type { Agent } from '@deepseek-ai/dsh-agent'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { ToolExecution, ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import type { NativeState } from './state.ts'
import { z } from 'zod'

// DSH's log contains rendered shell text, not the execution-local value. Never
// let stdout (including fake exit markers) or a reused call ID prove success.
const foreground = z.object({
  kind: z.literal('foreground'), exitCode: z.number().int().nullable(), signal: z.string().nullable(),
  timedOut: z.boolean(), aborted: z.boolean(), stopped: z.string().optional(),
  sandbox: z.object({ denied: z.boolean(), runnerFailed: z.boolean().optional(), remote: z.boolean().optional() }).optional(),
})
const background = z.object({ kind: z.enum(['background', 'promoted']), jobId: z.string().max(256) })
type Outcome = { status: 'failed' | 'success' | 'pending' | 'unknown'; exitCode?: number; jobId?: string }
type Pending = { seq: number; name: string; result?: Outcome }

export function outcomes() {
  const byAgent = new WeakMap<Agent, { open: Map<string, Pending>; committed: Map<number, Outcome> }>()
  function observe(agent: Agent, event: SessionEvent) {
    if (event.type === 'tool/call' && ['bash', 'pwsh'].includes(event.data.name)) {
      const bucket = byAgent.get(agent) ?? { open: new Map<string, Pending>(), committed: new Map<number, Outcome>() }
      byAgent.set(agent, bucket)
      const { callId, name } = event.data
      if (bucket.open.has(callId)) { bucket.open.delete(callId); return }
      if (bucket.open.size >= 128) bucket.open.delete(bucket.open.keys().next().value!)
      bucket.open.set(callId, { seq: event.seq, name })
    } else if (event.type === 'tool/result' && event.surfaceOp === 'append') {
      const bucket = byAgent.get(agent)
      const id = event.data.message.toolCallId
      const call = bucket?.open.get(id)
      if (!bucket || !call || event.sourceEventSeqs?.[0] !== call.seq) return
      bucket.open.delete(id)
      if (!call.result || event.data.message.isError || event.data.error) return
      if (bucket.committed.size >= 128) bucket.committed.delete(bucket.committed.keys().next().value!)
      bucket.committed.set(event.seq, call.result)
    }
  }
  function settle(exec: Readonly<ToolExecution>, result: Readonly<ToolExecutionResult>) {
    if (!exec.agent || exec.parent || exec.host || result.isError) return
    const call = byAgent.get(exec.agent)?.open.get(exec.callId)
    if (!call || call.name !== exec.name) return
    const job = background.safeParse(result.value)
    if (job.success) { call.result = { status: 'pending', jobId: job.data.jobId }; return }
    const shell = foreground.safeParse(result.value)
    if (!shell.success) return
    const { exitCode, signal, timedOut, aborted, stopped, sandbox } = shell.data
    const failed = signal !== null || timedOut || aborted || stopped !== undefined || sandbox?.denied || sandbox?.runnerFailed
    if (failed) call.result = { status: 'failed' }
    else if (exitCode !== null && !sandbox?.remote) call.result = { status: exitCode === 0 ? 'success' : 'failed', exitCode }
  }
  function overlay(agent: Agent, state: NativeState) {
    const bucket = byAgent.get(agent)
    return state.tools.map(tool => {
      if (tool.name !== 'bash' && tool.name !== 'pwsh') return tool
      const live = bucket?.committed.get(tool.seq)
      if (tool.jobId && (tool.status === 'success' || tool.status === 'failed') && (!live || live.status === 'pending')) return tool
      if (!live) return { ...tool, status: tool.status === 'success' ? 'unknown' as const : tool.status, tested: false }
      return { ...tool, ...live, tested: live.status === 'success' && tool.testCandidate === true }
    })
  }
  return { observe, settle, overlay }
}
