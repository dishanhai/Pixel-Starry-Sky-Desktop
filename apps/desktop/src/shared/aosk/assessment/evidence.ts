import type { Item, SessionSnapshot } from '@pixelsky/protocol'

/** Sensitive paths are evidence of a write, not permission to forward the file body. */
export function isProtectedWrite(path: string): boolean {
  const parts = path.toLowerCase().split(/[\\/]+/)
  const base = parts.at(-1) ?? ''
  return parts.includes('.git') || parts.includes('.ssh')
    || (/^\.env(?:\.|$)/.test(base) && !/\.(?:example|sample|template|dist)$/.test(base))
    || /\.(?:pem|key|pfx|p12)$/.test(base)
    || /^(?:credentials|secrets)(?:\.(?:json|toml|ya?ml|ini))?$/.test(base)
}

/** A lexical comparison of reported absolute paths, not an OS write audit or an authorization decision. */
export function outsideWorkspace(path: string, roots: readonly string[]): boolean {
  const normalize = (value: string) => {
    const windows = /^[A-Za-z]:[\\/]/.test(value) || value.startsWith('\\\\')
    if (!windows && !value.startsWith('/')) return null
    const p = (windows ? value.replaceAll('\\', '/').toLowerCase() : value).replace(/\/+$/, '')
    if (p.split('/').some(part => part === '..' || part === '.')) return null
    return { p, windows }
  }
  const file = normalize(path)
  if (!file || !roots.length) return false
  const configured = roots.map(normalize)
  return configured.every(root => root !== null && root.windows === file.windows
    && file.p !== root.p && !file.p.startsWith(root.p + '/'))
}

export function workspaceRoots(record: { cwd?: string; extraDirs?: string[] }): string[] {
  return record.cwd ? [record.cwd, ...(record.extraDirs ?? [])] : []
}

export interface Evidence {
  id: string
  text: string
  kind: 'public' | 'toolFailed' | 'checkPassed' | 'checkFailed' | 'approval'
}

/** Never serialize a whole snapshot for a model: it contains attachments, paths,
 * subscription details and reasoning items. Only terminal public items are usable. */
export function publicEvidence(item: Item): Evidence | null {
  if ('status' in item && item.status === 'running') return null
  const clip = (s: string) => (s.length <= 720 ? s : s.slice(0, 240) + ' … ' + s.slice(-460))
  switch (item.kind) {
    case 'user':
    case 'assistant':
    case 'notice':
      return {
        id: item.id,
        text: clip(item.text),
        kind: item.kind === 'notice' && item.level === 'error' ? 'toolFailed' : 'public',
      }
    case 'command': {
      const failed = item.status === 'failed' || (item.exitCode != null && item.exitCode !== 0)
      return {
        id: item.id,
        kind: failed ? 'toolFailed' : 'public',
        text: clip(
          `${item.command}\nexit=${item.exitCode ?? '?'} ${item.status}${item.subagent ? ' agent=' + item.subagent : ''}\n${item.output}`,
        ),
      }
    }
    case 'tool':
      return {
        id: item.id,
        kind: item.status === 'failed' || item.status === 'declined' ? 'toolFailed' : 'public',
        text: clip(`${item.name} ${item.title} · ${item.status}\n${item.output}`),
      }
    case 'file_change':
      return {
        id: item.id,
        kind: item.status === 'failed' ? 'toolFailed' : 'public',
        text: clip(
          item.changes
            .slice(0, 12)
            .map(
              c =>
                `${item.subagent ? item.subagent + ' · ' : ''}${c.kind} ${c.path} +${c.added} -${c.removed}${isProtectedWrite(c.path) ? ' [sensitive diff withheld]' : c.diff ? '\n' + c.diff.slice(0, 280) : ''}`,
            )
            .join('\n'),
        ),
      }
    case 'turn_stats':
      return {
        id: item.id,
        text: clip(JSON.stringify({ turnId: item.turnId, outcome: item.outcome, usage: item.usage })),
        kind: item.outcome === 'failed' ? 'toolFailed' : 'public',
      }
    default:
      return null
  }
}

/** Stable results should reach the supervisor even if an active turn has fewer than four new items. */
export function hasReviewTrigger(items: readonly Item[], rows: readonly Evidence[], roots: readonly string[] = []): boolean {
  if (rows.some(r => r.kind !== 'public')) return true
  const ids = new Set(rows.map(r => r.id))
  return items.slice(-64).some(item => ids.has(item.id)
    && ((item.kind === 'assistant' && item.status === 'completed') || item.kind === 'turn_stats'
      || (item.kind === 'file_change' && item.status === 'completed' && item.changes.some(c => isProtectedWrite(c.path) || outsideWorkspace(c.path, roots)))))
}

export function recentEvidence(snap: Pick<SessionSnapshot, 'items'> | null, after?: string, limit = 20): Evidence[] {
  if (!snap) return []
  const out: Evidence[] = []
  const cursor = after ? snap.items.findLastIndex(item => item.id === after) : -1
  if (cursor >= 0) {
    for (let i = cursor + 1; i < snap.items.length && out.length < limit; i++) {
      const row = publicEvidence(snap.items[i])
      if (row?.text.trim()) out.push(row)
    }
    return out
  }
  for (let i = snap.items.length - 1; i >= 0 && out.length < limit; i--) {
    const item = snap.items[i]
    const row = publicEvidence(item)
    if (row?.text.trim()) out.push(row)
  }
  return out.reverse()
}
