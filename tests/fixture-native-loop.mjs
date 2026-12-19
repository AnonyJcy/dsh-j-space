// Child of native-host.mjs. Run real Agent turns in an already isolated environment.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'

const [modules, bundle, phase, idA, idB] = process.argv.slice(2)
const workspace = process.cwd()
const root = dirname(workspace)
assert.equal(process.env.DSH_HOME, join(root, 'dsh'))
assert(['create', 'resume'].includes(phase) && idA && idB && idA !== idB)
const baseline = bundle === '--baseline'
const preset = baseline ? 'standard' : 'j-space'
const hostRequire = createRequire(join(modules, '..', 'package.json'))
const installAnchor = hostRequire.resolve('@deepseek-ai/dsh/package.json')
const hostImport = name => import(pathToFileURL(hostRequire.resolve(`@deepseek-ai/${name}`)))
const boot = await hostImport('dsh-app-boot')
const { LlmAdapter } = await hostImport('dsh-llm')
const profile = boot.loadProfile('native-host', 'web', installAnchor)
assert.deepEqual(profile.skippedBundles, [])
const resolution = await boot.createRuntimeResolution({ installAnchor, profile })
const overlay = join(root, 'headless.yml')
const disabled = ['hmr', 'web-startup', 'webserver', 'web-runtime', 'connection', 'desktop-product-telemetry', 'product-analytics',
  'session-log-download', 'open-in-app', 'directory-picker', 'session-controller', 'harness-dev-context', 'authentication-token',
  'file-upload', 'device-hub', 'remote-connection', 'ui-deliverables', 'deepseek-chat-import']
writeFileSync(overlay, JSON.stringify(disabled.map(id => ({ id, disabled: true }))))
const profileContext = {
  name: 'web', dir: profile.dir, patchPath: profile.patchPath, installAnchor,
  startedBundles: profile.layers.map(layer => layer.packageName), cwd: workspace, home: process.env.DSH_HOME,
  overlayPaths: baseline ? [overlay] : [join(bundle, 'cordis.patch.yml'), overlay], telemetryDisabledEnv: '1',
}
const patches = boot.readProfilePatches('native-host', profileContext, profile)
const leaf = join(profile.dir, 'cordis.yml')
if (phase === 'create') writeFileSync(leaf, '[]\n', { flag: 'wx' })
const ctx = await boot.boot('native-host', leaf, patches, async context => {
  context.provide('profileContext', profileContext)
  await context.plugin(boot.PluginPackages, { resolution })
})

const route = { provider: 'fixture', model: 'native-host' }
const runs = new Map()
const text = message => message.content.filter(block => block.type === 'text').map(block => block.text).join('')
const summary = 'Fixture summary without task state.'
const failingSummary = new Set()
class Scripted extends LlmAdapter {
  async resolveModel(provider, id) {
    return { provider, id, name: id, context: { contextWindow: 262144 }, defaultMaxTokens: 4096 }
  }
  async *stream(options) {
    let block = { type: 'text', text: 'Auxiliary response' }
    if (options.purpose === 'compaction') {
      block.text = failingSummary.has(options.sessionId) ? ' ' : summary
    } else if (!options.purpose) {
      const run = runs.get(options.sessionId)
      assert(run, 'Unsolicited conversation request outside an expected turn')
      run.requests.push(options)
      assert(run.requests.length <= 2, 'Unexpected extra model step')
      block = run.requests.length === 1 && run.tool ? run.tool : { type: 'text', text: run.reply }
    }
    yield { type: 'block-start', index: 0, blockType: block.type }
    if (block.type === 'text') yield { type: 'text-delta', index: 0, text: block.text }
    else yield { type: 'tool-call-delta', index: 0, id: block.id, name: block.name, argumentsDelta: block.arguments }
    yield { type: 'block-end', index: 0, block }
    yield { type: 'finish', reason: { kind: block.type === 'text' ? 'stop' : 'tool-calls' } }
  }
}

const handles = []
const events = new Map()
async function open(id, agentPreset = preset, resume = phase === 'resume') {
  events.set(id, [])
  const setup = async agentCtx => { await ctx.agentPresets.mount(agentCtx, agentPreset) }
  const handle = resume
    ? await ctx.agents.resume({ resumeSessionId: id, setup })
    : await ctx.agents.create({ sessionId: id, meta: { cwd: workspace, agentPreset }, agentOptions: route, setup })
  handles.push(handle)
  return handle.agent
}

async function turn(agent, prompt, name, args = {}) {
  const tool = name && { type: 'tool-call', name, arguments: JSON.stringify(args), id: randomUUID() }
  const run = { tool, requests: [], reply: `ack-${randomUUID()}` }
  const log = events.get(agent.id)
  const start = log.length
  runs.set(agent.id, run)
  try {
    agent.followup({ id: randomUUID(), role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: prompt }] })
    await agent.whenIdle()
    const emitted = log.slice(start)
    const end = emitted.filter(event => event.type === 'turn/end')
    assert.equal(end.length, 1, `Expected one completed turn: ${JSON.stringify(emitted.map(event => event.type))}`)
    assert.equal(end[0].data.reason.kind, 'completed', JSON.stringify(end[0].data))
    assert.equal(run.requests.length, tool ? 2 : 1)
    assert(run.requests[0].messages.some(message => message.role === 'user' && text(message) === prompt))
    assert(emitted.some(event => event.type === 'assistant/message' && JSON.stringify(event.data).includes(run.reply)))
    const result = tool && run.requests[1].messages.find(message => message.role === 'tool' && message.toolCallId === tool.id)
    if (tool) assert(result, `${name} result did not reach the next model request`)
    return { request: run.requests[0], result, emitted }
  } finally {
    runs.delete(agent.id)
  }
}

async function compact(agent, expectFailure = false) {
  const log = events.get(agent.id)
  const start = log.length
  if (expectFailure) failingSummary.add(agent.id)
  const invocation = await ctx.commands.execute(agent, '/compact', [], AbortSignal.timeout(15_000))
  failingSummary.delete(agent.id)
  assert.equal(invocation?.result.kind, expectFailure ? 'error' : 'success', JSON.stringify(invocation))
  const emitted = log.slice(start)
  const lifecycle = emitted.filter(event => ['compaction/start', 'compaction/summary', 'compaction/end'].includes(event.type))
  assert.deepEqual(lifecycle.map(event => event.type), expectFailure
    ? ['compaction/start', 'compaction/end'] : ['compaction/start', 'compaction/summary', 'compaction/end'])
  assert.equal(new Set(lifecycle.map(event => event.data.compactionId)).size, 1)
  assert.equal(Boolean(lifecycle.at(-1).data.error), expectFailure)
}

async function fixture(a, b) {
  if (phase === 'create') {
    const [one, two] = await Promise.all([turn(a, 'fixture payload '.repeat(800), 'read', { file_path: 'source.txt' }), turn(b, 'hello')])
    assert.match(text(one.result), /deterministic fixture source/)
    assert(!JSON.stringify(two.request.messages).includes('fixture payload'))
    await compact(a, true)
    await compact(a)
  }
  const round = await turn(a, 'continue')
  assert(round.request.messages.some(message => text(message).includes(summary)))
  assert(!(await turn(b, 'other')).request.messages.some(message => text(message).includes(summary)))
}

const markerA = 'alpha-checkpoint-83751'
const markerB = 'beta-checkpoint-21864'
const nativeTools = ['jspace_checkpoint', 'jspace_review', 'jspace_status']
function catalog(request, native) {
  assert.deepEqual(request.tools.map(t => t.name).filter(name => name.startsWith('jspace_')).sort(), native ? nativeTools : [])
}

function output(turn) {
  assert(!turn.result.isError, text(turn.result))
  return JSON.parse(text(turn.result))
}

function recovery(turn, marker) {
  // Old recovery messages remain in history; count only new committed messages.
  const added = turn.emitted.filter(e => e.type === 'user/message' && e.data.source.kind === 'j-space-recovery')
  assert.equal(added.length, marker ? 1 : 0, `Recovery count: ${JSON.stringify(added)}`)
  if (!marker) return
  const message = added[0].data
  assert.equal(message.source.sessionId, turn.request.sessionId)
  assert.match(text(message), /^\[J-Space recovery\]/)
  assert(text(message).includes(marker), text(message))
  assert(text(message).length <= 2000, 'Recovery must remain bounded')
  assert(turn.request.messages.some(m => m.id === message.id && text(m) === text(message)), 'Recovery missing on first actual request')
  return text(message)
}

async function native(a, b) {
  if (phase === 'create') {
    for (const id of ['standard', 'j-space-classic']) {
      const other = await open(randomUUID(), id)
      const clean = await turn(other, 'verify preset isolation')
      catalog(clean.request, false)
      recovery(clean)
    }
    const read = await turn(a, 'fixture payload '.repeat(800), 'read', { file_path: 'source.txt' })
    assert.match(text(read.result), /deterministic fixture source/)
    catalog(read.request, true)
    recovery(read)
    const [left, right] = await Promise.all([
      turn(a, 'record A', 'jspace_checkpoint', { summary: markerA, next: 'Inspect A', files: ['source.txt'] }),
      turn(b, 'record B', 'jspace_checkpoint', { summary: markerB, next: 'Inspect B', files: [] }),
    ])
    const visible = output(left).jspace
    const record = left.emitted.find(e => e.type === 'tool/result' && e.data.meta?.jspace?.id === visible.id)?.data.meta.jspace
    assert(record, 'Missing durable checkpoint metadata')
    assert.deepEqual(visible, { id: record.id, tested: false, files: 1, closed: false })
    assert.equal(record.summary, markerA)
    assert.equal(record.author, a.id)
    assert(record.id)
    const digest = createHash('sha256').update(readFileSync('source.txt')).digest('hex')
    assert.equal(record.files.length, 1)
    assert.equal(record.files[0].path, 'source.txt')
    assert.equal(record.files[0].sha256, digest)
    assert.match(record.files[0].workspace, /^[0-9a-f]{64}$/)
    assert.equal(output(right).jspace.files, 0)
    assert(right.emitted.some(e => e.type === 'tool/result' && e.data.meta?.jspace?.summary === markerB))
    const self = { checkpointId: record.id, summary: 'Reviewed A' }
    const refused = await turn(a, 'self-acceptance', 'jspace_review', { ...self, verdict: 'accepted' })
    assert.equal(refused.result.isError, true, 'A session cannot independently approve its own evidence')
    const checked = await turn(a, 'self-check', 'jspace_review', { ...self, verdict: 'self_checked' })
    assert.equal(output(checked).jspace.verdict, 'self_checked')
    await compact(a, true)
    recovery(await turn(a, 'after unsuccessful compaction'))
    await compact(a)
  }
  const [left, right] = await Promise.all([
    turn(a, 'inspect current A', 'jspace_status'), turn(b, 'inspect current B', 'jspace_status'),
  ])
  const snapshot = recovery(left, markerA)
  recovery(right, phase === 'resume' ? markerB : undefined)
  assert(left.request.messages.some(m => text(m).includes(summary)), 'Missing DSH summary on the replaced surface')
  assert(!left.request.messages.some(m => text(m).includes('fixture payload')), 'Uncompressed source still visible')
  for (const [current, own, other] of [[left, markerA, markerB], [right, markerB, markerA]]) {
    const status = output(current)
    assert(JSON.stringify(status).includes(own), `No checkpoint for ${own}`)
    assert(!JSON.stringify(status).includes(other), 'Cross-session state leak')
    assert(!JSON.stringify(current.request.messages).includes(other), 'Cross-session request leak')
  }
  if (phase === 'resume') assert.match(snapshot, /stale/i)
  else assert.doesNotMatch(snapshot, /stale evidence:/i)
  recovery(await turn(a, 'unchanged A'))
  recovery(await turn(b, 'unchanged B'))
}

try {
  assert.equal(ctx.get('webServer'), undefined)
  assert.equal(ctx.get('webStartup'), undefined)
  ctx.llm.registerAdapter([route.provider], new Scripted())
  ctx.on('session/event', (session, event) => { events.get(session.id)?.push(event) })
  const registered = await ctx.agentPresets.resolve(preset)
  assert(!registered.broken, `Preset activation failed: ${registered.broken}`)
  const a = await open(idA)
  const b = await open(idB)
  if (baseline) await fixture(a, b)
  else await native(a, b)
  console.log(JSON.stringify({ phase, preset, dsh: JSON.parse(readFileSync(installAnchor, 'utf8')).version,
    turns: [...events.values()].flat().filter(event => event.type === 'turn/end').length }))
} finally {
  try { await Promise.all(handles.map(handle => handle.dispose())) } finally { await ctx.fiber.dispose() }
}
