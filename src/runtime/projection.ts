import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import type {} from '@deepseek-ai/dsh-llm/types'
import { z } from 'zod'
import { createState, reduceEvent, stateSchema } from './state.ts'

// This is an attribution on DSH's ordinary inbox messages, not a new log event.
declare module '@deepseek-ai/dsh-llm/types' {
  interface MessageSourceMap {
    'j-space-recovery': { kind: 'j-space-recovery'; sessionId: string; key: string }
  }
}

const schema = z.object({
  id: z.string(), inherited: z.number().int().nonnegative(),
  native: stateSchema.nullable(), delivered: z.string().nullable(),
})
type Cell = z.infer<typeof schema>

// Projection units are shared across the installation. Never accumulate tool
// data for other presets. A child can see its fork context but can't inherit
// authorship, checkout evidence or approval from the parent's event prefix.
export const projection: ProjectionDefinition<'j-space.native.v2', Cell> = {
  key: 'j-space.native.v2', stateVersion: 2, stateSchema: schema,
  init(header, inherited) {
    return { id: header.id, inherited, delivered: null,
      native: header.agentPreset === 'j-space' ? createState(header.id) : null }
  },
  apply(cell, event) {
    if (event.seq < cell.inherited) return cell
    if (event.type === 'agent-preset/selected') {
      const enabled = event.data.agentPreset === 'j-space'
      if (enabled === (cell.native !== null)) return cell
      return { ...cell, native: enabled ? createState(cell.id) : null, delivered: null }
    }
    if (!cell.native) return cell
    const native = reduceEvent(cell.native, event)
    let delivered = cell.delivered
    if (event.type === 'user/message') {
      const source = event.data.source
      if (source.kind === 'j-space-recovery' && source.sessionId === cell.id) delivered = source.key
    }
    return native === cell.native && delivered === cell.delivered ? cell : { ...cell, native, delivered }
  },
}
