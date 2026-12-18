import type { Agent } from '@deepseek-ai/dsh-agent'
import type { SubagentRunInfo, SubagentRunEndInfo } from '@deepseek-ai/dsh-subagent'
import type { NativeState } from './state.ts'

interface Run {
  parentSessionId: string
  id: string
  runId: string
  stopReason?: string
  parentSeqAtEnd?: number
  contract?: string
  state?: NativeState
}

// A run is a live authority to review, not a durable alias. On a cold start
// reports remain in the log but cannot authorize new reviews by themselves.
export function participants() {
  const runs = new Map<string, Run>()
  const byChild = new Map<string, string>()
  function forget(run: Run) {
    runs.delete(run.runId)
    byChild.delete(run.id)
  }
  function start(info: SubagentRunInfo, contract?: string) {
    if (info.parentSessionId === info.id || runs.has(info.runId)) return
    const previous = runs.get(byChild.get(info.id) ?? '')
    if (previous) forget(previous)
    if (!info.local) return
    // Never retain a Session, a raw assistant reply, or a transcript.
    const { parentSessionId, id, runId } = info
    runs.set(runId, { parentSessionId, id, runId, contract })
    byChild.set(id, runId)
    if (runs.size > 128) forget(runs.values().next().value!)
  }
  function capture(agent: Agent, read: () => NativeState) {
    const run = runs.get(byChild.get(agent.id) ?? '')
    if (!run || run.stopReason) return
    const state = read()
    if (state.sessionId !== agent.id) return
    const checkpoints = state.checkpoints.filter(item => item.author === agent.id && item.seq >= agent.session.firstLifecycleSeq)
    if (checkpoints.length) run.state = { ...state, checkpoints }
  }
  function finish(info: SubagentRunEndInfo, parentSeq?: number) {
    const run = runs.get(info.runId)
    if (!run || run.stopReason || run.id !== info.id || run.parentSessionId !== info.parentSessionId) return
    run.stopReason = info.stopReason
    if (parentSeq !== undefined) run.parentSeqAtEnd = parentSeq
    if (run.stopReason !== 'completed') delete run.state
  }
  function childRun(agent: Agent, runId: string, contract?: string) {
    const run = runs.get(runId)
    return run?.parentSessionId === agent.id && run.contract === contract ? run : undefined
  }
  function childRuns(agent: Agent, contract?: string) {
    return [...runs.values()].filter(run => run.parentSessionId === agent.id && run.contract === contract)
      .map(({ runId, id, stopReason }) => ({ runId, id, ...(stopReason ? { stopReason } : {}) }))
  }
  function disposeParent(agent: Agent) {
    for (const run of runs.values()) if (run.parentSessionId === agent.id) forget(run)
  }
  return { start, capture, finish, childRun, childRuns, disposeParent }
}
