// Optional read-only integration check against published DSH host artifacts.
// Usage: node tests/dsh-host-compat.mjs /path/to/host/node_modules [expected-host-version]
// No profile writes, Agent execution, provider requests, or server restarts.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'

assert(process.argv[2], 'Pass the DSH host node_modules directory')
const modules = resolve(process.argv[2])
const hostRequire = createRequire(join(modules, '../package.json'))
const host = name => join(modules, '@deepseek-ai', name)
const text = path => readFileSync(path, 'utf8')
const manifest = name => JSON.parse(text(join(host(name), 'package.json')))
const { applyEntryPatches, parseEntryYaml } = await import(pathToFileURL(hostRequire.resolve('@deepseek-ai/cordis-plugin-include')))
const parse = path => parseEntryYaml(text(path))
const root = new URL('../', import.meta.url)
const own = relative => new URL(relative, root)
const jspacePatch = parse(own('cordis.patch.yml'))
const legacy = parse(own('preset/agent.cordis.yml'))
const standardPatch = parse(join(host('dsh-web-app'), 'presets/standard.patch.yml'))
const basePatch = parse(join(host('dsh-base'), 'cordis.patch.yml'))
const webPatch = parse(join(host('dsh-web-app'), 'cordis.patch.yml'))
const warnings = []
const warn = (...args) => warnings.push(args)
const presets = jspacePatch[0].insert.filter(row => row.name === '@deepseek-ai/dsh-agent-preset')
assert.deepEqual(jspacePatch[0].insert.filter(row => !presets.includes(row)), [
  { id: 'j-space-settings', name: '@anonyjcy/dsh-j-space/settings', config: {} },
])
assert.deepEqual(presets.map(row => row.config.id), ['j-space', 'j-space-classic'])
const bundleSkillExpression = "process.getBuiltinModule('node:path').join(process.getBuiltinModule('node:path').dirname(process.getBuiltinModule('node:module').createRequire(new URL('package.json', baseUrl)).resolve('@anonyjcy/dsh-j-space/package.json')), 'preset/skills')"
const flatten = entries => entries.flatMap(entry => [entry, ...(entry.group ? flatten(entry.config ?? []) : [])])
// Check the two owned rows separately; all other shared rows must match Standard.
const owned = ['persona', 'skill-filesystem']

const officialPlugins = standardPatch[0].insert[0].config.plugins
const officialDelegation = officialPlugins.find(entry => entry.id === 'delegation')
const normalize = entries => flatten(entries).map(entry => {
  const result = structuredClone(entry)
  if (result.group) delete result.config
  if (result.id === 'plan-mode') result.config.section = result.config.section.trim()
  if (owned.includes(result.id)) {
    delete result.config
    delete result.disabled
  }
  return result
}).sort((a, b) => a.id.localeCompare(b.id))
// Web composes Team services in the host and standard delegation tools in each preset.
const { data: composed } = applyEntryPatches([], [...basePatch, ...webPatch, ...jspacePatch], warn)
for (const preset of presets) {
  const { plugins, id } = preset.config
  const native = id === 'j-space'
  assert.equal(preset.name, '@deepseek-ai/dsh-agent-preset')
  assert.equal(preset.id, `preset-${id}`)
  assert.deepEqual(composed.filter(entry => entry.id === preset.id).map(entry => entry.config.plugins), [plugins])
  assert(flatten(plugins).every(entry => !/ralph|agent-team/.test(entry.name)), 'Only the host composes Team services')
  const runtime = { id: 'j-space-runtime', name: '@anonyjcy/dsh-j-space/runtime', config: {} }
  const shared = plugins.filter(row => row.id !== runtime.id)
  assert.deepEqual(normalize(shared), normalize(officialPlugins), `${id}: parity with the installed DSH standard preset`)
  assert.deepEqual(plugins.find(entry => entry.id === 'delegation'), officialDelegation, 'Standard scoped delegation and workflow group')
  const expected = structuredClone(legacy)
  expected.find(row => row.id === 'skill-filesystem').config.customSkillDirs = [
    { __jsExpr: native ? bundleSkillExpression.replace('preset/skills', 'native/skills') : bundleSkillExpression },
    ...officialPlugins.find(row => row.id === 'skill-filesystem').config.customSkillDirs,
  ]
  if (native) {
    expected.find(row => row.id === 'persona').config.prefix = 'You are a coding agent powered by the {{model}} model, using J-Space Native.'
    expected.push(runtime)
  }
  assert.deepEqual(plugins, expected, `${id}: exact J-Space configuration`)
}
const hostRows = flatten(composed)
for (const id of ['agent-team', 'tool-agent-team', 'ui-agent-team']) {
  const rows = hostRows.filter(entry => entry.id === id && !entry.disabled)
  assert.equal(rows.length, 1, id + ' composed exactly once by the host')
}
for (const id of ['tool-subagent-control', 'tool-subagent', 'tool-subagent-fork']) {
  const rows = hostRows.filter(entry => entry.id === id)
  assert.equal(rows.length, 1, id + ' has one base row')
  assert.equal(rows[0].disabled, true, id + ' is scoped to the Web preset')
}
// Discover the actual installed baseline, or enforce an explicit release version.
// Every coupled official package must still match; composition parity above is
// deliberately exact so a newer host cannot silently weaken the contract.
const baseline = process.argv[3] ?? manifest('dsh').version
for (const name of ['dsh', 'dsh-web-app', 'dsh-tool-agent-team']) {
  assert.equal(manifest(name).version, baseline, 'Verification baseline for ' + name)
}
const semver = hostRequire('semver')
const ownManifest = JSON.parse(text(own('package.json')))
assert(semver.satisfies(baseline, ownManifest.engines.dsh), 'DSH compatibility range admits the selected baseline')
assert(semver.satisfies(manifest('cordis').version, ownManifest.peerDependencies['@deepseek-ai/cordis']), 'Cordis peer admits the actual host prerelease without includePrerelease override')
assert.equal(warnings.length, 0, 'Official composition must apply without missing patch targets')
console.log(JSON.stringify({ ok: true, baseline: manifest('dsh').version, check: 'official YAML dialect and profile patch semantics; standard composition parity; built-in Team', warnings }, null, 2))
