import { describe, expect, it } from 'vitest'
import { createState, projectState, reduceEvent, recoverySnapshot, stateSchema, type NativeEvent } from '../src/runtime/state.ts'
import { outcomes } from '../src/runtime/outcomes.ts'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'

const event = (seq: number, type: string, data: unknown): NativeEvent => ({ seq, type, data })
const call = (seq: number, name: string, args = {}) => event(seq, 'tool/call', { name, callId: `call-${seq}`, turn: 1, step: 1, arguments: JSON.stringify(args) })
const result = (seq: number, source: number, meta?: unknown, isError = false): NativeEvent => ({
  ...event(seq, 'tool/result', { turn: 1, step: 1, meta, message: {
    toolCallId: `call-${source}`, source: { kind: 'tool', callId: `call-${source}` }, isError,
    content: [{ type: 'text', text: '[exit code: 0]' }],
  } }), surfaceOp: 'append', sourceEventSeqs: [source],
})
const receipt = { kind: 'checkpoint', id: 'c1', task: { id: 't1', version: 1, goal: 'Trace change', next: 'Verify', closed: false }, next: 'Verify', author: 'a', summary: 'Baseline', files: [], tested: false, toolSeqs: [] }

describe('durable Native state', () => {
  it('uses only committed matching receipts and does not transfer authorship', () => {
    const history = [call(1, 'jspace_checkpoint'), result(2, 1, { jspace: receipt })]
    const valid = projectState('a', history)
    expect(stateSchema.parse(JSON.parse(JSON.stringify(valid)))).toEqual(valid)
    expect(valid.checkpoints).toHaveLength(1)
    expect(projectState('b', history).task).toBeUndefined()
    expect(projectState('a', [history[0], { ...history[1], surfaceOp: 'replace' }]).task).toBeUndefined()
    expect(projectState('a', [call(1, 'read'), history[1]]).task).toBeUndefined()
    expect(projectState('a', [history[0], result(2, 1, { jspace: receipt }, true)]).task).toBeUndefined()
  })

  it('reopens old evidence when a DSH goal revision changes', () => {
    const state = projectState('a', [call(1, 'jspace_checkpoint'), result(2, 1, { jspace: receipt }),
      event(3, 'goal/change', { kind: 'goal/change', version: 1, operation: 'edit', goal: { id: 't1', revision: 2, objective: 'New goal', phase: 'active' } })])
    expect(state.task).toMatchObject({ version: 2, goal: 'New goal' })
    expect(state.checkpoints[0].stale).toBe(true)
    expect(recoverySnapshot(state)).not.toContain('Baseline')
    expect(reduceEvent(state, event(4, 'session/end-seed', { inherited: true }))).toMatchObject({ checkpoints: [] })
  })

  it('recognizes only completed compaction with a matched replacement, once', () => {
    const start = event(1, 'compaction/start', { compactionId: 'cx' })
    const summary = event(2, 'compaction/summary', { compactionId: 'cx' })
    const replacement = { ...event(3, 'user/message', { source: { kind: 'compact-checkpoint', compactionId: 'cx' } }), surfaceOp: { op: 'replace' }, sourceEventSeqs: [1, 2] }
    const end = event(4, 'compaction/end', { compactionId: 'cx' })
    for (const source of [{ kind: 'user' }, { kind: 'compact-checkpoint', compactionId: 'other' }]) {
      const unrelated = { ...replacement, data: { source } }
      expect(projectState('a', [start, summary, unrelated, end]).compactionSeq).toBe(-1)
    }
    for (const sourceEventSeqs of [[1], [2]]) {
      expect(projectState('a', [start, summary, { ...replacement, sourceEventSeqs }, end]).compactionSeq).toBe(-1)
    }
    expect(projectState('a', [start, summary, end]).compactionSeq).toBe(-1)
    expect(projectState('a', [start, summary, replacement, { ...end, data: { compactionId: 'cx', error: {} } }]).compactionSeq).toBe(-1)
    expect(projectState('a', [start, summary, replacement, end, { ...end, seq: 5 }]).compactionSeq).toBe(4)
  })

  it('distinguishes a live shell exit from output text, failure, and replay', () => {
    const shell = call(1, 'bash', { command: 'node --test suite.mjs' })
    const returned = result(2, 1)
    const state = projectState('a', [shell, returned])
    expect(state.tools[0]).toMatchObject({ status: 'unknown', tested: false, testCandidate: true })
    const agent = { id: 'a' } as Agent
    const another = { id: 'b' } as Agent
    const observer = outcomes()
    observer.observe(agent, shell as SessionEvent)
    observer.settle({ agent, callId: 'call-1', name: 'bash' } as ToolExecution, {
      isError: false, value: { kind: 'foreground', exitCode: 0, signal: null, timedOut: false, aborted: false }, content: [],
    })
    expect(observer.overlay(agent, state)[0].tested).toBe(false)
    observer.observe(agent, returned as SessionEvent)
    expect(observer.overlay(agent, state)[0]).toMatchObject({ status: 'success', tested: true })
    expect(observer.overlay(another, state)[0]).toMatchObject({ status: 'unknown', tested: false })
    expect(outcomes().overlay(agent, state)[0].tested).toBe(false)
    expect(projectState('a', [shell, result(2, 1, undefined, true)]).tools[0].status).toBe('failed')
    expect(createState('a').task).toBeUndefined()
  })
})
