import type { MessageId, UserMessage } from '@deepseek-ai/dsh-llm'
import { describe, expect, it } from 'vitest'
import { Config, overrides, resolveSettings } from '../src/runtime/settings.ts'
import { selectMode } from '../src/runtime/continuous.ts'

const message = (text: string, kind = 'user') => ({
  id: 'test' as MessageId, role: 'user', source: { kind }, content: [{ type: 'text', text }],
} as UserMessage)

describe('Native continuous mode', () => {
  it('defaults to standard and rejects unknown modes', () => {
    expect(Config({}).continuousMode).toBe('standard')
    expect(overrides({})).toEqual({})
    expect(() => Config({ continuousMode: 'always' } as never)).toThrow()
    expect(selectMode([message('ordinary')], 'standard')).toBeUndefined()
  })

  it('keeps explicit false values and validates snapshot bounds and option names', () => {
    expect(resolveSettings({ recovery: false, modeTags: false, goalGuidance: false })).toMatchObject({
      recovery: false, modeTags: false, goalGuidance: false, strictReview: true, snapshotChars: 2000,
    })
    for (const snapshotChars of [511, 512.5, 8001]) expect(() => resolveSettings({ snapshotChars })).toThrow()
    expect(() => resolveSettings({ typo: true } as never)).toThrow('Unknown J-Space setting')
  })

  it('applies the configured mode unless explicitly overridden for this input', () => {
    expect(selectMode([message('[持续] example')], 'standard', false)).toBeUndefined()
    expect(selectMode([message('implement')], 'continuous')).toEqual({ mode: 'continuous', objective: 'implement' })
    expect(selectMode([message('explain')], 'auto')?.mode).toBe('auto')
    expect(selectMode([message('[Auto] explain')], 'continuous')?.mode).toBe('auto')
    expect(selectMode([message('[标准] explain')], 'continuous')).toBeUndefined()
    expect(selectMode([message('[持续]\nimplement\nand test')], 'auto')).toEqual({ mode: 'continuous', objective: 'implement\nand test' })
  })

  it('ignores empty, quoted, ambiguous or synthetic triggers', () => {
    for (const text of ['[持续]', '> [持续] do it', '[continuous](url)', 'example [auto] test']) {
      expect(selectMode([message(text)], 'standard')).toBeUndefined()
    }
    for (const kind of ['goal', 'j-space-recovery', 'subagent', 'schedule']) {
      expect(selectMode([message('[持续] do it', kind)], 'continuous')).toBeUndefined()
    }
    expect(selectMode([message('task'), message('another')], 'continuous')).toBeUndefined()
    expect(selectMode([message('task'), message('continue', 'goal')], 'continuous')).toBeUndefined()
  })
})
