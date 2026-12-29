// Real native DSH installation smoke; no live profile, listener, provider or model.
// Usage: node tests/dsh-install-smoke.mjs /private/host/node_modules /absolute/plugin.tgz [expected-host-version]
// A dsh binary (e.g. /private/host/node_modules/.bin/dsh) is also accepted.
// All mutable state is retained in the printed NEW /tmp directory for inspection.
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

assert(process.argv[2] && process.argv[3], 'Pass isolated host node_modules (or dsh binary), packed tarball, and optional expected host version')
const supplied = resolve(process.argv[2])
const modules = supplied.endsWith('node_modules') ? supplied : resolve(dirname(realpathSync(supplied)), '../../..')
const hostRequire = createRequire(join(modules, '../package.json'))
const hostPackage = hostRequire.resolve('@deepseek-ai/dsh/package.json')
const hostManifest = JSON.parse(readFileSync(hostPackage, 'utf8'))
const hostBin = join(dirname(hostPackage), 'lib/bin.js')
const tarball = realpathSync(resolve(process.argv[3]))
assert(isAbsolute(tarball) && /\.tgz$/.test(tarball), 'Use an existing npm packed tarball, not a repository directory')
assert.equal(hostManifest.version, process.argv[4] ?? hostManifest.version)
const root = mkdtempSync(join(tmpdir(), 'jspace-native-install-'))
const env = {}
for (const name of ['PATH', 'SystemRoot', 'COMSPEC', 'PATHEXT', 'LANG', 'LC_ALL', 'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy']) {
  if (process.env[name]) env[name] = process.env[name]
}
for (const [name, leaf] of Object.entries({ HOME: 'home', USERPROFILE: 'home', DSH_HOME: 'dsh', DSH_AGENTS_HOME: 'agents', XDG_CONFIG_HOME: 'config', XDG_CACHE_HOME: 'cache', XDG_DATA_HOME: 'data', XDG_STATE_HOME: 'state', TMPDIR: 'tmp', TMP: 'tmp', TEMP: 'tmp', npm_config_cache: 'npm-cache', PNPM_HOME: 'pnpm', COREPACK_HOME: 'corepack' })) {
  env[name] = join(root, leaf)
  mkdirSync(env[name], { recursive: true })
}
env.DSH_TELEMETRY_DISABLED = '1'
env.DO_NOT_TRACK = '1'
env.npm_config_userconfig = join(root, 'empty.npmrc')
writeFileSync(env.npm_config_userconfig, '')
const workspace = join(root, 'workspace')
mkdirSync(workspace)
// Set isolation before loading any host package (some paths are captured at import).
for (const name of Object.keys(process.env)) delete process.env[name]
Object.assign(process.env, env)
process.chdir(workspace)
console.log(JSON.stringify({ phase: 'isolated', root, host: hostManifest.version }))
function cli(args, label) {
  const result = spawnSync(process.execPath, [hostBin, ...args], { cwd: workspace, env, encoding: 'utf8', timeout: 600_000, maxBuffer: 8 * 1024 * 1024 })
  writeFileSync(join(root, `${label}.stdout`), result.stdout ?? '')
  writeFileSync(join(root, `${label}.stderr`), result.stderr ?? '')
  assert.ifError(result.error)
  assert.equal(result.status, 0, `${label} failed; inspect isolated ${label}.stderr/stdout in ${root}`)
  return result.stdout
}
// Older DSH forwards this help to pnpm; newer DSH prints its own profile help.
assert.match(cli(['plugin', '--profile', 'web', '--help'], 'plugin-help'), /--profile|Usage: pnpm/)
cli(['plugin', '--profile', 'web', 'add', tarball], 'plugin-add')
const profileDir = join(env.DSH_HOME, 'profiles/web')
const manifest = () => JSON.parse(readFileSync(join(profileDir, 'package.json'), 'utf8'))
const packageName = '@anonyjcy/dsh-j-space'
const presets = ['j-space', 'j-space-classic']
const nativeTools = ['jspace_checkpoint', 'jspace_status', 'jspace_review']
assert(manifest().dependencies[packageName], 'Native add persisted the tarball dependency')
assert.equal(manifest().dsh.profile.bundles.filter(name => name === packageName).length, 1, 'Native add registered exactly one plugin bundle')
const fromProfile = createRequire(join(profileDir, 'package.json'))
assert.equal(fromProfile.resolve(`${packageName}/runtime`), join(dirname(fromProfile.resolve(`${packageName}/package.json`)), 'lib/runtime/index.js'))
for (const resource of ['icon', 'locale/en.json', 'locale/zh.json']) {
  assert.equal(fromProfile.resolve(`${packageName}/runtime/${resource}`), fromProfile.resolve(`${packageName}/${resource}`))
}
const importHost = name => import(pathToFileURL(hostRequire.resolve(name)))
const packageRoot = dirname(fromProfile.resolve(`${packageName}/package.json`))
const { Config } = await import(pathToFileURL(fromProfile.resolve(`${packageName}/settings`)))
const bootApi = await importHost('@deepseek-ai/dsh-app-boot')
assert(bootApi.isNativeConfigSchema(Config), 'Settings must use a host-projectable schema')
const projection = (await bootApi.createConfigProjector())(Config, 'j-space-settings')
assert.equal(projection.schema.anyOf[0].properties.goalGuidance.default, true)
assert.equal(projection.schema.anyOf[0].properties.continuousMode.default, 'standard')
for (const lang of ['zh', 'en']) {
  const { meta } = fromProfile(`${packageName}/locale/${lang}.json`)
  assert.equal(meta.title, 'J-Space')
  assert(meta.description.includes('/goal') && meta.description.includes('0.4'))
  assert(fromProfile(`${packageName}/settings/locale/${lang}.json`).meta.title)
  assert.equal(fromProfile.resolve(`${packageName}/settings/icon`), fromProfile.resolve(`${packageName}/icon`))
  const doc = join(packageRoot, meta.detail)
  const detail = readFileSync(doc, 'utf8')
  assert.match(detail, /^!\[[^\n]+\]\(progress\.svg\)$/m)
  for (const term of ['0.4.0-rc.1', '/goal', 'jspace_status', 'Classic']) assert(detail.includes(term))
  assert.match(readFileSync(join(dirname(doc), 'progress.svg'), 'utf8'), /viewBox="0 0 640 300"/)
}
const { parseEntryYaml: parse } = await importHost('@deepseek-ai/cordis-plugin-include')
const flatten = entries => entries.flatMap(entry => [entry, ...(entry.group ? flatten(entry.config ?? []) : [])])
const delegationRows = ['tool-subagent-control', 'tool-subagent', 'tool-subagent-fork']
const hostTeamRows = ['agent-team', 'tool-agent-team', 'ui-agent-team']
const delegationTools = ['subagent', 'subagent_fork', 'list_subagent_models', 'list_agents', 'send_message', 'wait_agent']
const teamTools = ['team_task_create', 'team_task_get', 'team_task_list', 'team_task_update']
const all = flatten(parse(cli(['--profile', 'web', '--dump-config'], 'dump-config')))
for (const presetId of presets) {
  assert.equal(all.filter(row => row.id === `preset-${presetId}`).length, 1)
  const preset = all.find(row => row.id === `preset-${presetId}`)
  assert.equal(preset.config.id, presetId)
  const local = flatten(preset.config.plugins)
  assert.equal(local.filter(row => row.name === `${packageName}/runtime`).length, Number(presetId === 'j-space'))
  assert.equal(new Set(local.map(row => row.id)).size, local.length, 'No duplicate preset rows')
  assert(local.every(row => !/ralph|agent-team/.test(row.name)), 'Only the host mounts Team services and task tools')
  for (const id of hostTeamRows) {
    assert.equal(all.filter(row => row.id === id && !row.disabled).length, 1, `${id} built-in host state`)
  }
  // Core tools are present only once within this agent's standing composition;
  // other shipped presets are intentionally separate capabilities, not duplicates.
  for (const id of ['tool-bash', 'tool-fs', 'tool-fs-search', 'tool-jobs', 'tool-skill', 'progress-updates', 'tool-document', 'tool-cordis', ...delegationRows]) {
    assert.equal(local.filter(row => row.id === id).length, 1, id)
    assert.equal(all.filter(row => row.id === id && !row.disabled).length, 0, `${id} must not also be host mounted`)
  }
}

async function runtime() {
  const installAnchor = hostPackage
  const profile = bootApi.loadProfile('jspace-smoke', 'web', installAnchor)
  assert.deepEqual(profile.skippedBundles, [], 'No incompatible or unresolved bundle skipped')
  const resolution = await bootApi.createRuntimeResolution({ installAnchor, profile })
  // Only surface/HMR rows are suppressed; the actual host capability services,
  // preset registry and every enabled J-Space composition row still activate.
  // Their intentionally unavailable browser consumers may remain pending.
  const overlay = ['hmr', 'web-startup', 'webserver', 'web-runtime', 'connection', 'desktop-product-telemetry', 'product-analytics'].map(id => ({ id, disabled: true }))
  writeFileSync(join(root, 'overlay.yml'), JSON.stringify(overlay))
  const profileContext = { name: 'web', dir: profile.dir, patchPath: profile.patchPath, installAnchor, startedBundles: profile.layers.map(layer => layer.packageName), cwd: workspace, home: env.DSH_HOME, overlayPaths: [join(root, 'overlay.yml')], telemetryDisabledEnv: '1' }
  const ctx = await bootApi.boot('jspace-smoke', join(profile.dir, 'cordis.yml'), bootApi.readProfilePatches('jspace-smoke', profileContext, profile), async ctx => {
    ctx.provide('profileContext', profileContext)
    await ctx.plugin(bootApi.PluginPackages, { resolution })
  })
  try {
    assert.equal(ctx.get('webServer'), undefined, 'Smoke must never bind a Web listener')
    assert.equal(ctx.get('webStartup'), undefined, 'Smoke cannot invoke a real Web startup')
    assert(ctx.get('agentTeams'), 'Built-in Team service mounted in the host')
    const hostRows = [...ctx.loader.entries()]
    for (const id of hostTeamRows) {
      const matching = hostRows.filter(row => row.options.id === id)
      assert.equal(matching.length, 1, `${id} mounted only by built-in host composition`)
      assert.equal(matching[0].fiber?.state, 2, `${id} is active in real Loader`)
    }
    for (const presetId of presets) await checkPreset(ctx, presetId)
  } finally {
    await ctx.fiber.dispose()
  }
}

async function checkPreset(ctx, presetId) {
    const native = presetId === 'j-space'
    const registered = await ctx.agentPresets.resolve(presetId)
    assert(!registered.broken, `Preset activation failed: ${registered.broken}`)
    const composition = (await ctx.agentPresets.compositionInventory()).find(row => row.id === presetId)
    assert(composition && !composition.broken, `${presetId} has an activated standing composition`)
    for (const row of composition.rows) if (row.enabled === true) assert.equal(row.fiberState, 2, `${row.entryId} activated`)
    const inspection = ctx.agentPresets.inspectCompositions().find(row => row.id === presetId)
    assert.deepEqual(inspection.leakedServices, [], 'Preset leaks no services outside its isolation realm')
    const modelSelection = { provider: 'fixture', model: 'jspace-smoke-model' }
    const handle = await ctx.agents.create({
      sessionId: randomUUID(),
      meta: { cwd: workspace, agentPreset: presetId },
      agentOptions: modelSelection,
      setup: async agentCtx => { await ctx.agentPresets.mount(agentCtx, presetId) },
    })
    const { agent } = handle
    try {
      const options = { cwd: workspace, scope: agent }
      const skills = await ctx.skills.list(options)
      for (const name of ['dsh-doc', 'dsh-upgrade-plugin']) {
        assert.equal(skills.filter(skill => skill.name === name).length, 1, name)
      }
      const jspace = skills.filter(skill => skill.name === 'j-space')
      assert.equal(jspace.length, 1, 'Packaged J-Space is discovered once through real scoped host skills')
      const skillRoot = native ? 'native' : 'preset'
      assert(jspace[0].path.includes('@anonyjcy') && jspace[0].path.endsWith(`/${skillRoot}/skills/j-space/SKILL.md`), 'Skill resolves inside the natively installed tarball')
      assert.equal(skills.filter(skill => skill.name === 'j-space-security').length, Number(native))
      const definition = await ctx.skills.get('j-space', options)
      assert(definition?.content.includes(native ? 'jspace_checkpoint' : 'control.py'), 'Real host loads the selected skill body')
      assert(!((await ctx.skills.list({ cwd: workspace })).some(skill => skill.name.startsWith('j-space'))), 'J-Space skills stay preset-scoped, not global')
      const { renderPrompt } = await importHost('@deepseek-ai/dsh-system-prompt')
      async function checkStep(teamEnabled) {
        assert.equal(ctx.agentTeams.isEnabled(agent), teamEnabled)
        const { ToolStep } = await importHost('@deepseek-ai/dsh-tools/pipeline')
        const toolStep = ToolStep.capture(ctx.tools, agent)
        const assembly = await ctx.systemPrompt.assemble({ agent, scope: agent, modelSelection, toolStep })
        assert.match(renderPrompt(assembly), native ? /jspace-smoke-model.*J-Space Native/ : /jspace-smoke-model.*J-Space Cognition Suite/)
        const names = assembly.tools.map(tool => tool.name)
        assert(!names.includes('workflow'), 'Removed DSH workflow must stay absent')
        for (const name of nativeTools) assert.equal(names.includes(name), native, `${presetId} scopes ${name}`)
        // The document plugin activates with the preset but waits for the office skill.
        for (const name of ['document_render', 'document_convert', 'document_recalculate']) {
          assert(!names.includes(name), name + ' must stay hidden before office skill activation')
        }
        assert.equal(new Set(names).size, names.length, 'Model tool catalog has no duplicate names')
        for (const name of ['bash', 'read', 'glob', 'grep', 'skill', 'cordis_inspect', 'plugin_manager', 'apply_patch', ...delegationTools]) {
          assert.equal(names.filter(tool => tool === name).length, 1, `Tool ${name} appears once with Team ${teamEnabled ? 'on' : 'off'}`)
        }
        for (const name of teamTools) assert.equal(names.includes(name), teamEnabled, `Team mode gates ${name}`)
        for (const name of ['spawn_teammate', 'interrupt_agent']) assert(!names.includes(name), `${name} is absent in the official Web defaults`)
        assert.equal(assembly.sections.filter(section => section.name === 'team:policy' && section.text.trim()).length, Number(teamEnabled))
      }
      await checkStep(false)
      await ctx.agentTeams.setEnabled(agent, true)
      await checkStep(true)
      await ctx.agentTeams.setEnabled(agent, false)
      await checkStep(false)
      console.log(JSON.stringify({ phase: 'runtime', preset: registered.id, activatedRows: composition.rows.filter(row => row.enabled === true).length, skill: jspace[0].path, skillBytes: Buffer.byteLength(definition.content) }))
    } finally {
      await handle.dispose()
    }
}
await runtime()
assert(!existsSync(join(env.DSH_HOME, '.agent-presets')), 'Native bundle integration must not depend on legacy preset auto-deployment')
console.log(JSON.stringify({ ok: true, root, baseline: hostManifest.version, tarball, sha256: createHash('sha256').update(readFileSync(tarball)).digest('hex'), coverage: ['native plugin add of npm tarball', 'persisted dependency and bundle discovery', 'native config dump', 'real Loader preset activation', 'preset-scoped filesystem skill discovery and body loading', 'real scoped persona rendering', 'standard delegation and Team task catalog with Team off/on/off', 'headless boot with no network listener'], limits: ['no provider credentials', 'no model execution or model E2E', 'no browser interaction', 'no current GUI/profile mutation'] }, null, 2))
