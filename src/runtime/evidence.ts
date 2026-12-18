import { createHash } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-fs'
import type {} from '@deepseek-ai/dsh-working-directory'
import type { FileEvidence } from './state.ts'

export const MAX_FILES = 8
const MAX_BYTES = 1024 * 1024

// Deliberately one path dialect even on Windows. Reject drive/UNC paths, ADS,
// aliases, control characters, empty segments and unbounded traversal costs.
function relativePath(path: string) {
  if (!path || path.length > 240 || /[\\:\x00-\x1f\x7f]/u.test(path)) return false
  const parts = path.split('/')
  return parts.length <= 24 && parts.every(part => part && !/[. ]$/.test(part)
    && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(part))
}

/** Only content digests and relative names cross the tool receipt boundary. */
export async function hashEvidence(
  ctx: Context, agent: Agent, paths: readonly string[], signal: AbortSignal,
): Promise<FileEvidence[]> {
  signal.throwIfAborted()
  if (paths.length > MAX_FILES || new Set(paths).size !== paths.length || !paths.every(relativePath)) {
    throw new Error(`Use up to ${MAX_FILES} distinct workspace-relative paths with / separators.`)
  }
  if (!paths.length) return []
  const { fs, workingDirectory: wd } = ctx
  if (wd.host(agent.session)) throw new Error('File evidence requires a local workspace.')
  const original = wd.get(agent.session)
  const cwd = await wd.ensure(agent, signal)
  if (cwd !== original) throw new Error('Workspace changed; verify the new workspace before retrying.')
  const opts = { cwd, signal }
  const root = await fs.resolve('.', opts)
  const workspace = createHash('sha256').update(root.targetKey).digest('hex')
  const files: FileEvidence[] = []
  const seen = new Set<string>()
  for (const path of paths) {
    signal.throwIfAborted()
    const target = await fs.resolve(path, opts)
    if (!fs.contains(root, target) || seen.has(target.targetKey)) throw new Error('Invalid or duplicate evidence target.')
    seen.add(target.targetKey)
    // contains() checks the canonical destination. Also reject links to other
    // in-tree files so that aliases cannot silently change the cited location.
    let prefix = ''
    for (const part of path.split('/')) {
      prefix = prefix ? `${prefix}/${part}` : part
      const info = await fs.lstat(prefix, opts, signal)
      if (info?.type !== (prefix === path ? 'file' : 'directory')) {
        throw new Error('Evidence must be an existing regular file without symbolic links.')
      }
    }
    const before = await fs.stat(target, signal)
    if (before?.type !== 'file' || (before.size ?? 0) > MAX_BYTES) throw new Error('Evidence must be a file up to 1 MiB.')
    // The provider enforces the cap even if the file grows after stat().
    const bytes = await fs.readBytes(target, signal, MAX_BYTES)
    const resolved = await fs.resolve(path, opts)
    const after = await fs.stat(target, signal)
    if (resolved.targetKey !== target.targetKey || after?.type !== 'file' || before.version !== after.version
      || bytes.length > MAX_BYTES || (after.size !== undefined && after.size !== bytes.length)) {
      throw new Error('Evidence changed while hashing; retry.')
    }
    files.push({ path, workspace, sha256: createHash('sha256').update(bytes).digest('hex') })
  }
  signal.throwIfAborted()
  if (wd.get(agent.session) !== cwd || wd.host(agent.session)) throw new Error('Workspace changed while hashing.')
  return files
}

/** Missing, inaccessible or unstable dependencies cannot establish freshness. */
export async function revalidateEvidence(
  ctx: Context, agent: Agent, files: readonly FileEvidence[], signal: AbortSignal,
): Promise<boolean> {
  try {
    const current = await hashEvidence(ctx, agent, files.map(f => f.path), signal)
    return current.every((file, i) => file.workspace === files[i].workspace && file.sha256 === files[i].sha256)
  } catch {
    signal.throwIfAborted()
    return false
  }
}
