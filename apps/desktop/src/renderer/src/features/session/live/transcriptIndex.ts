import type { Item } from '@pixelsky/protocol'
import { turnRevisions } from '@/features/coding/ai/turnChangesModel'
import { turnStarts } from './transcriptWindow'

interface TranscriptIndex {
  starts: number[]
  ends: Map<string, number>
  revisions: Map<string, string>
}

const cached = new WeakMap<readonly Item[], TranscriptIndex>()

export function transcriptIndex(items: readonly Item[]): TranscriptIndex {
  const previous = cached.get(items)
  if (previous) return previous
  const ends = new Map<string, number>()
  let start: number | null = null
  for (const item of items) {
    if (item.kind === 'user' && item.mode !== 'guidance') start = item.createdAt
    else if (item.kind === 'turn_stats' && start) ends.set(item.id, start + (item.usage.durationMs || 0))
  }
  const index = { starts: turnStarts(items), ends, revisions: turnRevisions(items) }
  cached.set(items, index)
  return index
}

// Only item_delta preserves these three indexes; reset, replace and rewind must get fresh ones.
export function inheritDeltaIndex(from: readonly Item[], to: readonly Item[]): void {
  const index = cached.get(from)
  if (index && from !== to) cached.set(to, index)
}
