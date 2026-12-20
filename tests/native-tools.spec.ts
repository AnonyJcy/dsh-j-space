import { createHash } from 'node:crypto'
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { SubagentRunEndInfo, SubagentRunInfo } from '@deepseek-ai/dsh-subagent'
import { hashEvidence, revalidateEvidence } from '../src/runtime/evidence.ts'
import { boundedSnapshot } from '../src/runtime/index.ts'
import { participants } from '../src/runtime/participants.ts'
import { createState, type NativeState } from '../src/runtime/state.ts'
import { registerNativeTools } from '../src/runtime/tools.ts'

function mockCtx(workspace: string, remote = false) {
  const root = resolve(workspace)
  const files = new Map<string, ToolDefinition>()
  const ctx = {
    workingDirectory: {
      host: () => (remote ? { label: 'remote' } : undefined),
      get: () => root,
      ensure: async () => root,
    },
    fs: {
      async resolve(rel: string, opts: { cwd: string }) {
        const { realpathSync } = await import('node:fs')
        const full = realpathSync(resolve(opts.cwd, rel))
        return { targetKey: full, displayPath: full }
      },
      contains(base: { targetKey: string }, target: { targetKey: string }) {
        return target.targetKey === base.targetKey || target.targetKey.startsWith(base.targetKey + '/')
      },
      async lstat(rel: string, opts: { cwd: string }) {
        const { lstatSync } = await import('node:fs')
        try {
          const s = lstatSync(resolve(opts.cwd, rel))
          const type = s.isSymbolicLink() ? 'symlink' : s.isFile() ? 'file' : s.isDirectory() ? 'directory' : 'other'
          return { version: `${s.size}:${s.mtimeMs}`, type, size: s.size }
        } catch {
          return undefined
        }
      },
      async stat(target: { targetKey: string }) {
        const { statSync } = await import('node:fs')
        try {
          const s = statSync(target.targetKey)
          const type = s.isFile() ? 'file' : s.isDirectory() ? 'directory' : 'other'
          return { version: `${s.size}:${s.mtimeMs}`, type, size: s.size }
        } catch {
          return undefined
        }
      },
      async readBytes(target: { targetKey: string }, _signal: AbortSignal, maxBytes: number) {
        const { readFileSync } = await import('node:fs')
        return new Uint8Array(readFileSync(target.targetKey)).subarray(0, maxBytes + 1)
      },
    },
    tools: {
      register(def: ToolDefinition) {
        files.set(def.name, def)
        return () => files.delete(def.name)
      },
    },
  }
  return { ctx: ctx as unknown as Context, registered: files }
}

function makeAgent(id: string, firstLifecycleSeq = 0): Agent {
  return { id, session: { id, firstLifecycleSeq } } as unknown as Agent
}

function makeExec(agent: Agent): ToolRunContext {
  return {
    agent,
    signal: new AbortController().signal,
  } as unknown as ToolRunContext
}

describe('Native tools, evidence and participant validation', () => {
  const temps: string[] = []
  function tempDir() {
    const dir = mkdtempSync(join(tmpdir(), 'jspace-tools-test-'))
    temps.push(dir)
    return dir
  }

  afterEach(() => {
    while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true })
  })

  it('presents committed receipts without exposing hashes or claiming pending acceptance', async () => {
    const { ctx, registered } = mockCtx(tempDir())
    const agent = makeAgent('root')
    registerNativeTools(ctx, () => createState(agent.id), { strictReview: true })
    const checkpoint = registered.get('jspace_checkpoint')!
    const review = registered.get('jspace_review')!
    expect(registered.get('jspace_status')!.presentCall?.({})).toMatchObject({ kind: 'read' })
    expect(review.presentCall?.({ verdict: 'accepted' })?.title).not.toContain('通过')
    const meta = JSON.parse(JSON.stringify(await checkpoint.execute({ summary: 'Tested', next: 'Verify' }, makeExec(agent))))
    const result = { content: [], isError: false, meta }
    const shown = checkpoint.presentResult?.({}, result)
    expect(shown?.title).toContain('检查点')
    expect(JSON.stringify(shown)).not.toContain(meta.jspace.id)
    expect(review.presentResult?.({}, result)).toBeUndefined()
    expect(checkpoint.presentResult?.({}, { ...result, isError: true })).toBeUndefined()
    expect(checkpoint.presentResult?.({}, { ...result, meta: {} })).toBeUndefined()
  })

  it('hashes local evidence safely, rejects symlinks/traversal, and detects staleness', async () => {
    const dir = tempDir()
    mkdirSync(join(dir, 'src'))
    writeFileSync(join(dir, 'src/a.ts'), 'export const a = 1\n')
    const linkPath = join(dir, 'src/link.ts')
    symlinkSync(join(dir, 'src/a.ts'), linkPath)

    const { ctx } = mockCtx(dir)
    const agent = makeAgent('root')
    const signal = new AbortController().signal

    const hashed = await hashEvidence(ctx, agent, ['src/a.ts'], signal)
    expect(hashed).toHaveLength(1)
    expect(hashed[0].sha256).toBe(createHash('sha256').update('export const a = 1\n').digest('hex'))
    expect(await revalidateEvidence(ctx, agent, hashed, signal)).toBe(true)
    expect(await revalidateEvidence(ctx, agent, [], signal)).toBe(true)

    writeFileSync(join(dir, 'src/a.ts'), 'export const a = 2\n')
    expect(await revalidateEvidence(ctx, agent, hashed, signal)).toBe(false)

    await expect(hashEvidence(ctx, agent, ['src/link.ts'], signal)).rejects.toThrow(/symbolic links/)
    await expect(hashEvidence(ctx, agent, ['../escape.ts'], signal)).rejects.toThrow(/workspace-relative/)
    await expect(hashEvidence(ctx, agent, ['CON.txt'], signal)).rejects.toThrow(/workspace-relative/)
    await expect(hashEvidence(ctx, agent, ['src/a.ts', 'src/a.ts'], signal)).rejects.toThrow(/workspace-relative/)

    const remoteCtx = mockCtx(dir, true).ctx
    await expect(hashEvidence(remoteCtx, agent, ['src/a.ts'], signal)).rejects.toThrow(/local workspace/)
    expect(await revalidateEvidence(remoteCtx, agent, hashed, signal)).toBe(false)
  })

  it('enforces strict child review, post-child test receipt, and task contract isolation', async () => {
    const dir = tempDir()
    writeFileSync(join(dir, 'target.txt'), 'verified payload\n')
    const { ctx, registered } = mockCtx(dir)
    const signal = new AbortController().signal
    const parent = makeAgent('parent-1')
    const child = makeAgent('child-1', 3)

    const runs = participants()
    const contractA = JSON.stringify(['t1', 1, false])
    const contractB = JSON.stringify(['t1', 2, false])

    runs.start({ runId: 'run-1', id: 'child-1', parentSessionId: 'parent-1', provider: 'spawn', local: true } as SubagentRunInfo, contractA)
    const [fileDigest] = await hashEvidence(ctx, child, ['target.txt'], signal)
    const childState: NativeState = {
      ...createState('child-1'),
      lastSeq: 6,
      task: { id: 't1', version: 1, goal: 'Check target', next: 'Hand back', closed: false },
      checkpoints: [{
        id: 'cp-child-1',
        seq: 5,
        author: 'child-1',
        summary: 'Verified target',
        next: 'Await review',
        task: { id: 't1', version: 1, goal: 'Check target', next: 'Hand back', closed: false },
        files: [fileDigest],
        toolSeqs: [],
        tested: false,
        stale: false,
      }],
    }
    runs.capture(child, () => childState)
    runs.finish({ runId: 'run-1', id: 'child-1', parentSessionId: 'parent-1', provider: 'spawn', local: true, stopReason: 'completed' } as SubagentRunEndInfo, 10)

    let currentParentState: NativeState = {
      ...createState('parent-1'),
      lastSeq: 12,
      task: { id: 't1', version: 1, goal: 'Check target', next: 'Review child', closed: false },
      tools: [
        { seq: 8, callId: 'c8', name: 'bash', status: 'success', exitCode: 0, testCandidate: true, tested: true, taskId: 't1', version: 1 },
        { seq: 11, callId: 'c11', name: 'read', status: 'success', testCandidate: false, tested: false, taskId: 't1', version: 1 },
        { seq: 12, callId: 'c12', name: 'bash', status: 'success', exitCode: 0, testCandidate: true, tested: true, taskId: 't1', version: 1 },
      ],
    }

    registerNativeTools(ctx, () => currentParentState, {
      strictReview: true,
      childRun: (agent, runId) => runs.childRun(agent, runId, contractA),
      childRuns: agent => runs.childRuns(agent, contractA),
    })

    const reviewTool = registered.get('jspace_review')!
    const statusTool = registered.get('jspace_status')!

    const status = await statusTool.execute({}, makeExec(parent)) as { children: Array<{ runId: string; checkpointId?: string }> }
    expect(status.children).toEqual([{ id: 'child-1', runId: 'run-1', stopReason: 'completed', checkpointId: 'cp-child-1' }])

    // Pre-child test (seq 8 < 10) or non-test tool (seq 11) cannot satisfy strictReview acceptance
    await expect(reviewTool.execute({
      checkpointId: 'cp-child-1', runId: 'run-1', verdict: 'accepted', summary: 'Too early', toolSeqs: [8],
    }, makeExec(parent))).rejects.toThrow(/after the child finished/)

    await expect(reviewTool.execute({
      checkpointId: 'cp-child-1', runId: 'run-1', verdict: 'accepted', summary: 'Not a test', toolSeqs: [11],
    }, makeExec(parent))).rejects.toThrow(/after the child finished/)

    // Post-child test (seq 12 >= 10) succeeds
    const accepted = await reviewTool.execute({
      checkpointId: 'cp-child-1', runId: 'run-1', verdict: 'accepted', summary: 'Verified on target', toolSeqs: [12],
    }, makeExec(parent)) as { jspace: { verdict: string; tested: boolean; runId: string } }
    expect(accepted.jspace).toMatchObject({ verdict: 'accepted', tested: true, runId: 'run-1' })

    // Different contract hides stale run
    expect(runs.childRun(parent, 'run-1', contractB)).toBeUndefined()
  })

  it('bounds recovery snapshots safely without splitting surrogate pairs', () => {
    const emojiTail = `${'a'.repeat(500)}😀`
    const out = boundedSnapshot(emojiTail, 512)
    expect(out.length).toBeLessThanOrEqual(512)
    expect(out.endsWith('See jspace_status for omitted details.')).toBe(true)
    expect(out).not.toMatch(/[\uD800-\uDBFF]$/)
  })
})
