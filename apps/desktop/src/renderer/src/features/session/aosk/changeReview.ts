import type { Item } from '@pixelsky/protocol'
import type { AoskEvidence } from '../../../../../shared/types/ai'
import { isProtectedWrite, type WriteObservations } from '../../../../../shared/aosk/assessment/write-observation'
import { runningChanges, type RunningChanges } from '../runningChanges'

export const CHANGE_REVIEW_EVENT = 'pixelsky.aosk.changeReview'
export interface ChangeReviewSelection {
  userItemId: string | null
  refs: string[]
}

export function changeReviewSelection(changes: RunningChanges): ChangeReviewSelection {
  return { userItemId: changes.userItemId, refs: changes.edits.map(edit => edit.id) }
}

/** Re-resolve only the IDs explicitly selected by the user in the current turn. */
export function selectedReviewEdits(items: readonly Item[], selection: ChangeReviewSelection) {
  const current = runningChanges(items, null)
  if (!current || current.userItemId !== selection.userItemId) return null
  const refs = new Set(selection.refs)
  return current.edits.filter(edit => refs.has(edit.id))
}

export function reviewEvidenceSample(edits: RunningChanges['edits']): RunningChanges['edits'] {
  const first = new Map<string, string>()
  for (const edit of edits) {
    const actor = edit.subagent ? 'agent:' + (edit.subagentCall ?? edit.subagent) : 'main'
    if (!first.has(actor)) first.set(actor, edit.id)
  }
  const selected = new Set([...first.values()].slice(0, 20))
  for (const edit of edits) {
    if (selected.size >= 20) break
    selected.add(edit.id)
  }
  return edits.filter(edit => selected.has(edit.id))
}

export function changeReviewEvidence(edits: RunningChanges['edits'], writes: WriteObservations): AoskEvidence[] {
  const evidence: AoskEvidence[] = []
  const sample = reviewEvidenceSample(edits)
  const actors = new Map<string, Set<string>>()
  for (const edit of sample) {
    for (const target of writes[edit.id] ?? []) {
      if (!target.key || target.sensitive || (target.permission !== 'workspace' && target.permission !== 'granted')) continue
      const sources = actors.get(target.key) ?? new Set<string>()
      sources.add(edit.subagent ? 'agent:' + (edit.subagentCall ?? edit.subagent) : 'main')
      actors.set(target.key, sources)
    }
  }
  for (const edit of sample) {
    const slices: string[] = []
    let included = 0
    for (const [index, change] of edit.changes.entries()) {
      const path = writes[edit.id]?.[index]
      if (edit.id.startsWith('cx-child-') && !edit.cwd &&
        !/^(?:[a-z]:)?\//i.test(change.path.replaceAll(String.fromCharCode(92), '/'))) continue
      if (!path || path.reported !== change.path || path.sensitive || isProtectedWrite(change.path) ||
        (path.permission !== 'workspace' && path.permission !== 'granted') || !change.diff.trim()) continue
      const head = path.display.split(/[\\/]/).at(-1)?.slice(0, 180) ?? ''
      // The verified display path can be absolute for explicitly granted external directories.
      const label = path.permission === 'workspace' ? path.display.slice(0, 260) : head
      slices.push([label, change.kind, '+' + change.added, '-' + change.removed,
        path.key && (actors.get(path.key)?.size ?? 0) > 1 ? '[mixed sources]' : ''].filter(Boolean).join(' ') +
        '\n' + change.diff.slice(0, 900) + (change.diff.length > 900 ? '\n[diff excerpt truncated]' : ''))
      if (++included >= 4) break
    }
    if (slices.length) evidence.push({
      id: edit.id,
      text: [
        (edit.subagent ? 'Agent ' + edit.subagent.slice(0, 80) : 'Main agent') +
          ' · change in this turn; excerpts only. Omitted files in this record: ' + (edit.changes.length - included) +
          '. Omitted change records in this selection: ' + (edits.length - sample.length) + '.',
        ...slices,
      ].join('\n').slice(0, 1450) + '\n[excerpt ends]',
    })
  }
  return evidence
}
