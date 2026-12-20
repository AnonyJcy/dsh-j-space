import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { parseDocument } from 'yaml'

interface Expr { __jsExpr: string }
interface Entry {
  id: string
  name: string
  group?: boolean
  disabled?: boolean | Expr
  isolate?: Record<string, boolean>
  config?: any
}

const root = new URL('../', import.meta.url)
function parse(relative: string) {
  const doc = parseDocument(readFileSync(new URL(relative, root), 'utf8'), {
    customTags: [{ tag: 'tag:yaml.org,2002:js', resolve: (value: string) => ({ __jsExpr: value }) }],
  })
  expect(doc.errors).toEqual([])
  expect(doc.warnings).toEqual([])
  return doc.toJS()
}
const manifest = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'))
const bundle = parse(manifest.dsh.bundle.patch)
const declaration: Entry = bundle[0].insert[0]
const plugins: Entry[] = declaration.config.plugins
const classic: Entry[] = bundle[0].insert[1].config.plugins
const legacy: Entry[] = parse('preset/agent.cordis.yml')
function flatten(entries: Entry[]): Entry[] {
  return entries.flatMap(row => [row, ...(row.group ? flatten(row.config) : [])])
}
function row(id: string) {
  const result = flatten(plugins).find(entry => entry.id === id)
  expect(result, id).toBeDefined()
  return result!
}

// Only these exact package-owned expressions are evaluated. Native bundle !!js
// receives the PROFILE baseUrl; legacy deployed files retain their own baseUrl.
const bundleSkillExpression = "process.getBuiltinModule('node:path').join(process.getBuiltinModule('node:path').dirname(process.getBuiltinModule('node:module').createRequire(new URL('package.json', baseUrl)).resolve('@anonyjcy/dsh-j-space/package.json')), 'preset/skills')"
const legacySkillExpression = "process.getBuiltinModule('node:url').fileURLToPath(new URL('skills/', baseUrl))"
function skillDirectory(entries: Entry[], baseUrl: URL) {
  const expression = entries.find(entry => entry.id === 'skill-filesystem')!.config.customSkillDirs[0].__jsExpr
  expect([bundleSkillExpression, bundleSkillExpression.replace('preset/skills', 'native/skills'), legacySkillExpression]).toContain(expression)
  return resolve(Function('process', 'baseUrl', `return ${expression}`)(process, baseUrl))
}

describe('DSH 0.3.0 J-Space preset composition', () => {
  it('declares Native and Classic once, using separate packaged skill roots', () => {
    expect(manifest.version).toMatch(/^\d+\.\d+\.\d+/)
    expect(bundle).toHaveLength(1)
    expect(bundle[0].insert).toMatchObject([
      { id: 'preset-j-space', name: '@deepseek-ai/dsh-agent-preset', config: { id: 'j-space', name: 'J-Space Native' } },
      { id: 'preset-j-space-classic', name: '@deepseek-ai/dsh-agent-preset', config: { id: 'j-space-classic', name: 'J-Space Classic' } },
      { id: 'j-space-settings', name: '@anonyjcy/dsh-j-space/settings', config: {} },
    ])
    expect(skillDirectory(plugins, root)).toBe(resolve(fileURLToPath(new URL('native/skills/', root))))
    expect(skillDirectory(legacy, new URL('preset/', root))).toBe(skillDirectory(classic, root))
    expect(plugins.filter(row => row.name === `${manifest.name}/runtime`)).toEqual([
      { id: 'j-space-runtime', name: `${manifest.name}/runtime`, config: {} },
    ])
    expect(manifest.exports['./runtime']).toBe('./lib/runtime/index.js')
    expect(manifest.files).toEqual(expect.arrayContaining(['native', 'lib', 'preset']))
    expect(Object.keys(manifest.dependencies).some(name => name.startsWith('@deepseek-ai/dsh-'))).toBe(false)
    expect(row('persona').config.prefix).toContain('J-Space Native')
  })

  it('resolves installed skills from a distinct native profile, including URL-special path characters', () => {
    const profile = mkdtempSync(join(tmpdir(), 'j-space profile # '))
    try {
      const installed = join(profile, 'node_modules', '@anonyjcy', 'dsh-j-space')
      for (const dir of ['native', 'preset']) mkdirSync(join(installed, dir, 'skills'), { recursive: true })
      writeFileSync(join(installed, 'package.json'), JSON.stringify({
        name: manifest.name, exports: { './package.json': './package.json' },
      }))
      expect(skillDirectory(plugins, pathToFileURL(profile + sep))).toBe(join(installed, 'native', 'skills'))
      expect(skillDirectory(classic, pathToFileURL(profile + sep))).toBe(join(installed, 'preset', 'skills'))
      expect(skillDirectory(plugins, pathToFileURL(profile + sep))).not.toBe(join(profile, 'preset', 'skills'))
    } finally {
      expect(dirname(resolve(profile))).toBe(resolve(tmpdir()))
      expect(basename(profile).startsWith('j-space profile # ')).toBe(true)
      rmSync(profile, { recursive: true, force: true })
    }
  })

  it('preserves all shared rows, including official skills and Classic persona', () => {
    for (const rows of [classic, plugins]) {
      const expected = structuredClone(legacy)
      expected.find(row => row.id === 'skill-filesystem')!.config.customSkillDirs[0] =
        rows.find(row => row.id === 'skill-filesystem')!.config.customSkillDirs[0]
      if (rows === plugins) {
        expected.find(row => row.id === 'persona')!.config.prefix = row('persona').config.prefix
        expected.push({ id: 'j-space-runtime', name: `${manifest.name}/runtime`, config: {} })
      }
      expect(rows).toEqual(expected)
      const ids = flatten(rows).map(row => row.id)
      expect(new Set(ids).size).toBe(ids.length)
    }
  })

  it('leaves Team services and model-selection settings to the host', () => {
    for (const entry of flatten(plugins)) {
      expect(entry.id).not.toMatch(/ralph|agent-team|tool-subagent-list-agents|subagent-model-selection-settings/)
      expect(entry.name).not.toMatch(/ralph|agent-team|dsh-tool-subagent\/model-selection-settings/)
      expect(entry.config ?? {}).not.toHaveProperty('backgroundMode')
      expect(entry.config ?? {}).not.toHaveProperty('modelSelectionSettings')
    }
  })

  it('uses standard DSH subagent tools and an isolated workflow engine', () => {
    const workflow = row('delegation')
    expect(workflow.group).toBe(true)
    expect(workflow.isolate).toEqual({ workflowEngine: true })
    expect(workflow.config.map((entry: Entry) => entry.id)).toEqual([
      'tool-subagent-control', 'tool-subagent', 'tool-subagent-fork', 'workflow-ptc', 'tool-workflow',
    ])
    expect(row('tool-subagent-control')).toMatchObject({
      name: '@deepseek-ai/dsh-tool-subagent-control', config: { interrupt: false },
    })
    expect(row('tool-subagent').config).toEqual({ provider: 'spawn', toolName: 'subagent', modelSelection: true, modelDiscovery: true })
    expect(row('tool-subagent-fork').config).toEqual({ provider: 'fork', toolName: 'subagent_fork' })
    expect(row('workflow-ptc').config).toEqual({ provider: 'spawn' })
    expect(row('tool-workflow').name).toBe('@deepseek-ai/dsh-tool-workflow')
  })

  it('adds time context and scheduling while preserving standard tool defaults', () => {
    expect(row('time-context').name).toBe('@deepseek-ai/dsh-time-context')
    expect(row('tool-schedule').name).toBe('@deepseek-ai/dsh-tool-schedule')
    expect(row('tool-web').config).toEqual({ fetch: true, searchTimeoutMs: 60000 })
    expect(row('tool-fs').config).toBeUndefined()
    expect(row('tool-document').name).toBe('@deepseek-ai/dsh-tool-document')
    expect(row('tool-cordis').name).toBe('@deepseek-ai/dsh-tool-cordis')
    expect(row('tool-fs-search').config).toEqual({ sampleOverCapGlobResults: false })
    expect(row('tool-todo').config).toEqual({ allowParallelInProgress: true })
    expect(row('command-goal').name).toBe('@deepseek-ai/dsh-command-goal')
    expect(row('present').name).toBe('@deepseek-ai/dsh-tool-present')
    expect(row('tool-plugin-manager').disabled).toEqual({ __jsExpr: "!ctx.get('profileContext')" })
    expect(row('tool-plugin-market').name).toBe('@deepseek-ai/dsh-plugin-market/tools')
    expect(row('tool-plugin-market').disabled).toBe(true)
    expect(row('planning').isolate).toEqual({ planMode: true })
    expect(row('compaction').isolate).toEqual({ compaction: true, toolResultPruner: true })
  })

  it.each(['linux', 'win32'])('selects the correct shell on %s', platform => {
    const disabled = (id: string) => {
      const expr = (row(id).disabled as Expr).__jsExpr
      expect(expr).toMatch(/^process\.platform (===|!==) 'win32'$/)
      return Function('process', `return ${expr}`)({ platform })
    }
    expect(disabled('tool-bash')).toBe(platform === 'win32')
    expect(disabled('tool-pwsh')).toBe(platform !== 'win32')
  })
})
