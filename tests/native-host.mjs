// Usage: node tests/native-host.mjs /path/to/dsh/node_modules [unpacked-package-dir]
// Offline: actual DSH Web composition and Agent loop, only the model is scripted.
// The optional --baseline in place of the package runs Standard ONLY (fixture diagnostic).
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { accessSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

assert(process.argv[2], 'Supply the DSH host node_modules directory')
const modules = resolve(process.argv[2])
const baseline = process.argv[3] === '--baseline'
const bundle = resolve(process.argv[3] ?? fileURLToPath(new URL('../', import.meta.url)))
const worker = fileURLToPath(new URL('fixture-native-loop.mjs', import.meta.url))
const root = mkdtempSync(join(tmpdir(), 'jspace-native-loop-'))
try {
  const env = { DSH_TELEMETRY_DISABLED: '1', DO_NOT_TRACK: '1' }
  for (const key of ['PATH', 'SystemRoot', 'COMSPEC', 'PATHEXT', 'LANG', 'LC_ALL']) {
    if (process.env[key]) env[key] = process.env[key]
  }
  for (const [key, dir] of Object.entries({
    HOME: 'home', USERPROFILE: 'home', DSH_HOME: 'dsh', DSH_AGENTS_HOME: 'agents',
    XDG_CONFIG_HOME: 'config', XDG_CACHE_HOME: 'cache', XDG_DATA_HOME: 'data', XDG_STATE_HOME: 'state',
    TMPDIR: 'tmp', TMP: 'tmp', TEMP: 'tmp',
  })) {
    env[key] = join(root, dir)
    mkdirSync(env[key], { recursive: true })
  }
  const workspace = join(root, 'workspace')
  mkdirSync(workspace)
  writeFileSync(join(workspace, 'source.txt'), 'deterministic fixture source\n')
  if (!baseline) {
    accessSync(join(bundle, 'lib/runtime/index.js')) // run the package's build first
    // The temp root is an ancestor of the disposable profile, never a real DSH installation.
    const link = join(root, 'node_modules', '@anonyjcy', 'dsh-j-space')
    mkdirSync(dirname(link), { recursive: true })
    symlinkSync(bundle, link, 'junction')
  }
  const ids = [randomUUID(), randomUUID()]
  for (const phase of baseline ? ['create', 'resume'] : ['create', 'resume', 'settings', 'disabled']) {
    if (phase === 'resume') writeFileSync(join(workspace, 'source.txt'), 'changed while host was stopped\n')
    // Restart the entire host, not just a handle. No JS singleton can carry the checkpoint over.
    const proc = spawnSync(process.execPath, [worker, modules, baseline ? '--baseline' : bundle, phase, ...ids], {
      env, cwd: workspace, timeout: 90_000, stdio: 'inherit',
    })
    assert.ifError(proc.error)
    assert.equal(proc.status, 0, `Native host ${phase} failed (signal ${proc.signal})`)
  }
  console.log(JSON.stringify({ ok: true, suite: baseline ? 'Standard fixture only' : 'J-Space Native',
    real: ['Agent loop', 'tool dispatch', 'manual /compact', 'two sessions', 'cold resume'],
    nativeChecks: baseline ? [] : ['preset scope', 'checkpoint', 'review', 'recovery', 'stale evidence', 'mode selection', 'paused goal', 'native goal round', 'settings overrides', 'runtime off'],
    simulated: ['model responses', 'compaction summary'], profile: 'disposable' }))
} finally {
  rmSync(root, { force: true, recursive: true })
}
