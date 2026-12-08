import type { Item, SessionSnapshot } from '@pixelsky/protocol'
import { isProtectedWrite, type WriteObservations, type WriteObservation } from './write-observation'

export function writeRisk(target: Pick<WriteObservation, 'sensitive' | 'permission' | 'scope'>): 'protected' | 'outside' | 'unbound' | 'unresolved' | null {
  if (target.sensitive) return 'protected'
  if (target.permission === 'outside') return 'outside'
  if (target.permission !== 'unknown') return null
  return target.scope === 'unbound' ? 'unbound' : 'unresolved'
}

export interface Evidence {
  id: string
  text: string
  kind: 'public' | 'toolFailed' | 'checkPassed' | 'checkFailed' | 'approval'
}

/** Never serialize a whole snapshot for a model: it contains attachments, paths,
 * subscription details and reasoning items. Only terminal public items are usable. */
export function publicEvidence(item: Item, observations?: WriteObservations): Evidence | null {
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
          `${item.command}\nexit=${item.exitCode ?? '?'} ${item.status}${item.wrapper ? ' shell=' + item.wrapper.shell : ''}${item.cwd ? ' cwd=' + item.cwd : ''}${item.subagent ? ' agent=' + item.subagent : ''}\n${item.output}`,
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
              (c, index) => {
                const file = observations?.[item.id]?.[index]
                const sensitive = file?.sensitive || isProtectedWrite(c.path)
                const diff = !sensitive && (file?.permission === 'workspace' || file?.permission === 'granted')
                  ? c.diff.slice(0, 280)
                  : ''
                return [item.subagent, c.kind, file?.display ?? c.path, '+' + c.added, '-' + c.removed,
                  file && '[scope=' + file.scope + ', permission=' + file.permission + ']',
                  sensitive ? '[sensitive diff withheld]' : diff ? '\n' + diff : ''].filter(Boolean).join(' ')
              },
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
export function hasReviewTrigger(items: readonly Item[], rows: readonly Evidence[], observations?: WriteObservations): boolean {
  if (rows.some(r => r.kind !== 'public')) return true
  const ids = new Set(rows.map(r => r.id))
  return items.slice(-64).some(item => ids.has(item.id)
    && ((item.kind === 'assistant' && item.status === 'completed') || item.kind === 'turn_stats'
      || (item.kind === 'file_change' && item.status === 'completed' && (item.changes.some(c => isProtectedWrite(c.path))
        || observations?.[item.id]?.some(target => target.sensitive || target.permission === 'outside')))))
}

/** A completed deliverable or tool receipt can be distilled before the native turn ends. */
export function hasDistillTrigger(items: readonly Item[], rows: readonly Evidence[]): boolean {
  const ids = new Set(rows.map(row => row.id))
  for (let i = items.length - 1; i >= 0 && ids.size; i--) {
    const item = items[i]
    if (item.kind === 'user' && item.mode !== 'guidance') break
    if (!ids.delete(item.id)) continue
    if (item.kind === 'turn_stats' || ((item.kind === 'assistant' || item.kind === 'command'
      || item.kind === 'tool' || item.kind === 'file_change') && (item.status === 'completed' || item.status === 'failed')))
      return true
  }
  return false
}

export function recentEvidence(snap: Pick<SessionSnapshot, 'items'> | null, after?: string, limit = 20, observations?: WriteObservations): Evidence[] {
  if (!snap) return []
  const out: Evidence[] = []
  const cursor = after ? snap.items.findLastIndex(item => item.id === after) : -1
  if (cursor >= 0) {
    for (let i = cursor + 1; i < snap.items.length && out.length < limit; i++) {
      const row = publicEvidence(snap.items[i], observations)
      if (row?.text.trim()) out.push(row)
    }
    return out
  }
  for (let i = snap.items.length - 1; i >= 0 && out.length < limit; i--) {
    const item = snap.items[i]
    const row = publicEvidence(item, observations)
    if (row?.text.trim()) out.push(row)
  }
  return out.reverse()
}
