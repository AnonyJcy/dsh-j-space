import type { Context } from '@deepseek-ai/cordis'
import Schema from '@deepseek-ai/schemastery'

// The preset registry mounts child entries in a separate scope. Publish only
// configuration globally, never tools, prompt sections or agent state.
const fields = {
  enabled: Schema.boolean().description('启用 Native 运行时、工具和提示 / Enable Native runtime, tools and guidance'),
  executionGuidance: Schema.boolean().description('执行效率指引 / Execution guidance'),
  goalGuidance: Schema.boolean().description('首轮 Goal 验收提示 / First-round Goal review guidance'),
  modeTags: Schema.boolean().description('识别单次模式前缀 / Interpret per-request mode tags'),
  continuousMode: Schema.union(['standard', 'auto', 'continuous'] as const).description('默认任务模式 / Default task mode'),
  recovery: Schema.boolean().description('恢复会话和压缩后的任务快照 / Restore task snapshots after resume or compaction'),
  snapshotChars: Schema.number().step(1).min(512).max(8000).description('快照字符上限 / Snapshot character limit'),
  strictReview: Schema.boolean().description('独立验收要求子任务结束后的父会话测试 / Require a parent test after child completion'),
}
export const overrides = Schema.object(fields)
export const Config = Schema.object({
  enabled: fields.enabled.default(true), executionGuidance: fields.executionGuidance.default(true),
  goalGuidance: fields.goalGuidance.default(true), modeTags: fields.modeTags.default(true),
  continuousMode: fields.continuousMode.default('standard'), recovery: fields.recovery.default(true),
  snapshotChars: fields.snapshotChars.default(2000), strictReview: fields.strictReview.default(true),
})
export type Settings = Readonly<ReturnType<typeof Config>>
export function resolveSettings(input: Partial<Settings>) {
  for (const key of Object.keys(input)) {
    if (!Object.hasOwn(fields, key)) throw new Error(`Unknown J-Space setting: ${key}`)
  }
  return Object.freeze(Config(input))
}
declare module '@deepseek-ai/cordis' {
  interface Context { jSpaceSettings: Settings }
}

export const name = 'j-space-settings'
export function apply(ctx: Context, config: Partial<Settings> = {}) {
  ctx.provide('jSpaceSettings', resolveSettings(config))
}
