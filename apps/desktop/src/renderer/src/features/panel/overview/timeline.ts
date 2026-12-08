import type { FileChange, Item } from '@pixelsky/protocol'

type TimelineItem = Extract<Item, { kind: 'user' | 'notice' | 'turn_stats' | 'todo' | 'file_change' | 'command' | 'tool' }>
type FileItem = Extract<TimelineItem, { kind: 'file_change' }>

export type TimelineEntry =
  | { item: Exclude<TimelineItem, FileItem> }
  | { item: FileItem; files: Map<string, { file: FileChange; itemId: string }> }

export function isTimelineItem(item: Item): item is TimelineItem {
  switch (item.kind) {
    case 'file_change': return item.changes.length > 0 || item.status !== 'completed'
    case 'tool': return item.tool === 'task' || item.status === 'failed' || item.status === 'declined'
    case 'user': return !item.reconnect
    case 'todo':
    case 'notice':
    case 'command':
    case 'turn_stats': return true
    default: return false
  }
}

/** Newest first. Merge adjacent completed edits from the same agent without crossing a turn or hiding failures. */
export function timelineEntries(items: readonly Item[], limit = 8): TimelineEntry[] {
  const entries: TimelineEntry[] = []
  for (const item of items) {
    if (!isTimelineItem(item)) continue
    const previous = entries.at(-1)
    const group = item.kind === 'file_change' && item.status === 'completed' &&
      previous && 'files' in previous && previous.item.status === 'completed' &&
      previous.item.subagentCall === item.subagentCall && previous.item.subagent === item.subagent
      ? previous : null
    if (!group && entries.length >= limit) break
    if (item.kind === 'file_change') {
      const row = group ?? { item, files: new Map<string, { file: FileChange; itemId: string }>() }
      for (const file of item.changes) {
        if (!row.files.has(file.path)) row.files.set(file.path, { file, itemId: item.id })
      }
      if (!group) entries.push(row)
    } else entries.push({ item })
  }
  return entries
}
