import { lstatSync, realpathSync, statSync } from 'node:fs'
import { posix, win32 } from 'node:path'
import { CHAT_PROJECT_ID, type Item } from '@pixelsky/protocol'
import { isProtectedWrite, type AoskScopeBinding, type WriteObservations, type WriteTarget } from '../../../shared/aosk/assessment/write-observation'
import { writeRisk } from '../../../shared/aosk/assessment/evidence'
import type { SupervisionIncident } from '../../../shared/aosk/assessment/incidents'

const windows = process.platform === 'win32'
const paths = windows ? win32 : posix
const driveAbsolute = /^[a-z]:[\\/]/i
const unc = /^(?:\\\\|\/\/)[^\\/]+[\\/][^\\/]+/

function nativeSpelling(input: string): string {
  if (!windows) return input
  const mount = /^\/mnt\/([a-z])(?:\/(.*))?$/i.exec(input)
  if (mount) return mount[1] + ':\\' + (mount[2] ?? '').replaceAll('/', '\\')
  if (/^\\\\\?\\UNC\\/i.test(input)) return '\\\\' + input.slice(8)
  return input.startsWith('\\\\?\\') && driveAbsolute.test(input.slice(4)) ? input.slice(4) : input
}

function nativeAbsolute(input: string): boolean {
  return windows
    ? (driveAbsolute.test(input) || unc.test(input)) && !/^\\\\[?.]\\/.test(input)
    : posix.isAbsolute(input)
}

/** A relative result from the native path API is required. Sibling prefixes are never in scope. */
function relativeInside(root: string, target: string): string | null {
  const relative = paths.relative(root, target)
  if (relative === '..' || relative.startsWith('..' + paths.sep) || paths.isAbsolute(relative)) return null
  // Canonical components retain disk casing. Windows also supports case-sensitive directories.
  if (windows) {
    const components = (p: string) => p.slice(win32.parse(p).root.length).split('\\').filter(Boolean)
    const targetParts = components(target)
    if (components(root).some((part, index) => part !== targetParts[index])) return null
  }
  return windows ? relative.replaceAll('\\', '/') : relative
}

/** Resolve on the execution machine. Existing ancestors may be links even when the leaf is missing. */
export class PathResolver {
  constructor(private readonly cwd?: string) {}

  resolve(input: string, toolCwd = this.cwd): { actual: string; key: string } | null {
    if (!input || input.includes('\0')) return null
    const path = nativeSpelling(input)
    const base = toolCwd && nativeSpelling(toolCwd)
    if (windows && (!nativeAbsolute(path) && (/^[a-z]:/i.test(path) || /^[\\/]/.test(path)))) return null
    if (!windows && (driveAbsolute.test(path) || path.startsWith('\\\\'))) return null
    // Preserve dot segments until the filesystem resolves them, including a link followed by "..".
    let cursor = nativeAbsolute(path) ? path : base && nativeAbsolute(base) ? base + paths.sep + path : null
    if (!cursor) return null
    const missing: string[] = []
    for (;;) {
      try {
        const entry = lstatSync(cursor, { throwIfNoEntry: false })
        if (entry) {
          if (missing.length && !entry.isDirectory() && !entry.isSymbolicLink()) return null
          const real = nativeSpelling(realpathSync.native(cursor))
          const actual = paths.join(real, ...missing)
          return { actual, key: actual }
        }
      } catch {
        // Inaccessible, dangling, or cyclic links cannot establish a workspace boundary.
        return null
      }
      const parent: string = paths.dirname(cursor)
      const name = paths.basename(cursor)
      if (parent === cursor || !name || name === '.' || name === '..') return null
      missing.unshift(name)
      cursor = parent
    }
  }

  directory(input: string): string | undefined {
    const resolved = this.resolve(input)
    return resolved && statSync(resolved.actual, { throwIfNoEntry: false })?.isDirectory() ? resolved.actual : undefined
  }
}

export function verifyPathIncident(scope: WorkspaceScopeResolver, items: readonly Item[], incident: SupervisionIncident): boolean {
  const original = incident.entry.write
  if (!original || !incident.refs.length) return false
  const refs = new Set(incident.refs)
  const observations = scope.observe(items, refs)
  return [...refs].every(id => {
    const matching = observations[id]?.filter(target => target.operation === original.operation
      && ((original.key != null && target.key === original.key) || target.reported === original.reported))
    return !!matching?.length && matching.every(target => writeRisk(target) === null)
  })
}

export class WorkspaceScopeResolver {
  private readonly paths: PathResolver
  private readonly root?: string
  private readonly grants: string[]
  private readonly bound: boolean

  constructor(record: { cwd?: string; projectId?: string; extraDirs?: readonly string[] }, chatRoot?: string, binding?: AoskScopeBinding) {
    this.paths = new PathResolver(record.cwd)
    const cwd = record.cwd ? this.paths.resolve(record.cwd)?.actual : undefined
    const storage = chatRoot ? this.paths.resolve(chatRoot)?.actual : undefined
    const pinned = (path: string) => {
      const actual = this.paths.resolve(path)?.actual
      return actual && relativeInside(path, actual) === '' ? actual : undefined
    }
    // Adopted Codex threads can be filed under Chat while still running in their original folder.
    this.bound = !!binding?.workspace || record.projectId !== CHAT_PROJECT_ID || !!(storage && cwd && relativeInside(storage, cwd) === null)
    this.root = binding?.workspace ? pinned(binding.workspace) : this.bound ? cwd : undefined
    this.grants = [
      ...(record.extraDirs ?? []).flatMap(path => this.paths.resolve(path)?.actual ?? []),
      ...(binding?.extraDirs ?? []).flatMap(path => pinned(path) ?? []),
    ]
  }

  inspect(reported: string, toolCwd?: string): WriteTarget {
    const resolved = this.paths.resolve(reported, toolCwd)
    const sensitive = isProtectedWrite(reported) || !!(resolved && isProtectedWrite(resolved.actual))
    if (!resolved) return { reported, display: reported, scope: 'unresolved', permission: 'unknown', sensitive }
    const relative = this.root ? relativeInside(this.root, resolved.actual) : null
    const scope = relative !== null ? 'workspace' : this.root ? 'external' : this.bound ? 'unresolved' : 'unbound'
    const permission = scope === 'workspace' ? 'workspace' : this.grants.some(root => relativeInside(root, resolved.actual) !== null)
      ? 'granted' : scope === 'external' ? 'outside' : 'unknown'
    return { ...resolved, reported, display: relative ?? resolved.actual, scope, permission, sensitive }
  }

  workspaceDirectory(): string | undefined {
    return this.root ? this.paths.directory(this.root) : undefined
  }

  observe(items: readonly Item[], refs: ReadonlySet<string>): WriteObservations {
    const observations: WriteObservations = Object.create(null)
    const checked = new Map<string, WriteTarget>()
    for (const item of items) {
      if (item.kind !== 'file_change' || item.status !== 'completed' || !refs.has(item.id)) continue
      observations[item.id] = item.changes.map(change => {
        if (item.id.startsWith('cx-child-') && !item.cwd && !nativeAbsolute(change.path))
          return { reported: change.path, display: change.path, operation: change.kind,
            scope: 'unresolved', permission: 'unknown', sensitive: isProtectedWrite(change.path) }

        const key = JSON.stringify([item.cwd, change.path])
        let target = checked.get(key)
        if (!target) {
          target = this.inspect(change.path, item.cwd)
          checked.set(key, target)
        }
        return { ...target, operation: change.kind }
      })
    }
    return observations
  }
}
