import type { EngineEvent } from '@pixelsky/protocol'

// The renderer already has a sequenced, deduplicated stream. This metadata-only tap is dormant
// without an open monitor. No second IPC connection, requests, raw errors, prompts or tool payloads.
export type RequestNote = {
  kind: 'start' | 'route' | 'usage' | 'counters' | 'retry' | 'error' | 'reconnect' | 'end'
  at: number
  turn: string
  model?: string
  engineDefault?: boolean
  from?: string
  id?: string
  attempt?: number
  status?: number
  input?: number
  cached?: number
  output?: number
  result?: 'completed' | 'interrupted' | 'failed'
}
const safeId = (v: unknown) => typeof v === 'string' && /^[\w.:/+-]{1,128}$/.test(v) ? v : undefined
export function requestNote(e: EngineEvent, turn: string | null, at: number): RequestNote | undefined {
  if (e.type === 'turn_started')
    return { kind: 'start', at, turn: e.turnId, model: safeId(e.execution?.model), ...(e.execution?.model === null ? { engineDefault: true } : {}) }
  if (e.type === 'turn_completed') return { kind: 'end', at, turn: e.turnId, result: e.outcome }
  if (e.type === 'request_retry' && e.retry)
    return { kind: 'retry', at, turn: e.retry.turnId, attempt: e.retry.attempt ?? undefined }
  if (e.type === 'context' && turn) {
    const c = e.context
    if (c?.source === 'request' && !c.saved && !c.stale && c.observedAt != null && (c.output != null || c.input != null))
      return { kind: 'counters', at: c.observedAt, turn, input: c.input ?? undefined, cached: c.cacheRead ?? undefined, output: c.output ?? undefined }
  }
  if (e.type === 'request_usage')
    return { kind: 'usage', at: e.request.observedAt, turn: e.request.turnId, model: safeId(e.request.model), id: e.request.messageId }
  if (e.type !== 'item_completed' && e.type !== 'item_started') return
  const item = e.item
  if (item.kind === 'user' && item.reconnect && (item.turnId || turn))
    return { kind: 'reconnect', at: item.createdAt || at, turn: (item.turnId || turn)!, attempt: item.reconnect, id: item.id }
  if (item.kind !== 'notice') return
  const route = item.modelReroute
  if (route?.turnId)
    return { kind: 'route', at: route.at, turn: route.turnId, model: safeId(route.to), from: safeId(route.from), id: item.id }
  if (item.level === 'error' && turn)
    return { kind: 'error', at, turn, status: item.error?.status, id: item.id }
}
const taps = new Map<string, Set<(note: RequestNote) => void>>()
export function watchRequestNotes(session: string, fn: (e: RequestNote) => void) {
  const group = taps.get(session) ?? new Set()
  group.add(fn)
  taps.set(session, group)
  return () => { group.delete(fn); if (!group.size) taps.delete(session) }
}
export function observedSessionEvent(id: string, turn: string | null, e: EngineEvent) {
  const group = taps.get(id)
  if (!group?.size || e.type === 'item_delta') return
  const note = requestNote(e, turn, Date.now())
  if (note) group.forEach(fn => fn(note))
}
export function appendNote(previous: RequestNote[], note: RequestNote): RequestNote[] {
  if (note.id && previous.some(e => e.turn === note.turn && e.kind === note.kind && e.id === note.id)) return previous
  return [...previous.slice(-19), note]
}
