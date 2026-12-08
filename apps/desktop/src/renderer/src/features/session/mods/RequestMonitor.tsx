import { useEffect, useMemo, useState } from 'react'
import { Activity } from 'lucide-react'
import type { Item, SessionSnapshot } from '@pixelsky/protocol'
import { useEngineState } from '@/features/engine'
import { Section } from '@/features/panel/overview/Section'
import { tr } from '@/i18n/core'
import { appendNote, watchRequestNotes, type RequestNote } from './requestEvents'

/** Indexed lazily: text deltas do not change the last structural item's kind/id or the turn. */
function historySelector(sessionId: string) {
  let key = ''
  type Stat = Extract<Item, { kind: 'turn_stats' }>
  type Route = NonNullable<Extract<Item, { kind: 'notice' }>['modelReroute']>
  let last: { stat?: Stat; route?: Route } = {}
  return (snap: SessionSnapshot | undefined) => {
    if (!snap || snap.record.id !== sessionId) {
      if (key) { key = ''; last = {} }
      return last
    }
    const tail = snap.items.at(-1)
    const next = [snap.turnId, snap.items.length, tail?.kind, tail?.id, snap.items[0]?.id].join('|')
    if (key === next) return last
    key = next
    const stat = snap.items.findLast((i): i is Stat => i.kind === 'turn_stats' && (!snap.turnId || i.turnId === snap.turnId))
    const turn = snap.turnId ?? stat?.turnId
    const route = turn ? snap.items.findLast(i => i.kind === 'notice' && i.modelReroute?.turnId === turn) : null
    const r = route?.kind === 'notice' ? route.modelReroute : undefined
    if (last.stat !== stat || last.route !== r) last = { stat, route: r }
    return last
  }
}
const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
const ms = (x: number | undefined) => x == null || !Number.isFinite(x) ? tr('mods.noData') : x < 1000 ? x + ' ms' : (x / 1000).toFixed(2) + ' s'
function Info({ label, value }: { label: string; value: string }) {
  return <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] gap-1 border-b border-line-subtle py-1 last:border-none">
    <dt className="text-fg-muted">{label}</dt><dd className="break-all text-right font-medium text-fg">{value}</dd>
  </div>
}
function noteText(e: RequestNote): string {
  if (e.kind === 'counters') return [e.input, e.cached, e.output].map(v => v ?? '–').join(' / ')
  if (e.kind === 'route') return [e.from, e.model].filter(Boolean).join(' → ')
  if (e.result) return tr(`mods.result.${e.result}`)
  if (e.status) return 'HTTP ' + e.status
  if (e.attempt != null) return '#' + e.attempt
  return e.model ?? (e.engineDefault ? tr('mods.defaultModel') : '')
}
export function RequestMonitor({ sessionId }: { sessionId: string }) {
  const [notes, setNotes] = useState<RequestNote[]>([])
  useEffect(() => watchRequestNotes(sessionId, e => setNotes(prev => appendNote(prev, e))), [sessionId])
  const select = useMemo(() => historySelector(sessionId), [sessionId])
  const history = useEngineState(s => select(s.snapshots[sessionId]))
  const live = useEngineState(s => s.snapshots[sessionId]?.turnId)
  const settings = useEngineState(s => s.snapshots[sessionId]?.execution)
  const liveUsage = useEngineState(s => s.snapshots[sessionId]?.liveTurnUsage)
  const retry = useEngineState(s => s.snapshots[sessionId]?.retry)
  const turn = live ?? history.stat?.turnId ?? notes.at(-1)?.turn
  const entries = notes.filter(e => e.turn === turn)
  const start = entries.find(e => e.kind === 'start')
  const requested = start?.model ?? (live ? settings?.model : null) ??
    (start?.engineDefault || (live && settings?.model === null) ? tr('mods.defaultModel') : null)
  const route = entries.findLast(e => e.kind === 'route')?.model ?? history.route?.to
  const usage = live ? liveUsage : history.stat?.usage
  const first = usage && Object.values(usage.models).flatMap(m => m.firstTokenMs != null ? [m.firstTokenMs] : [])
  const outcome = entries.findLast(e => e.kind === 'end')?.result ?? history.stat?.outcome
  const trouble = outcome === 'failed' || !!(retry && retry.turnId === turn)
  return <Section id="requests" title={tr('mods.request')} icon={Activity}
    summary={requested ?? (live ? tr('mods.live') : outcome ? tr(`mods.result.${outcome}`) : tr('mods.noData'))}
    tone={trouble ? 'warn' : undefined}>
    {!turn ? <p className="py-2 text-fg-muted">{tr('mods.noTurn')}</p> : <>
      <p className="mb-1 flex items-center justify-between gap-2 text-meta text-fg-muted">
        <span>{tr(live ? 'mods.live' : 'mods.lastTurn')}</span>
        <code title={turn} className="max-w-[65%] truncate">{turn}</code>
      </p>
      <dl className="tabular-nums">
        <Info label={tr('mods.reqModel')} value={requested ?? tr('mods.unknown')} />
        <Info label={tr('mods.route')} value={route ?? tr('mods.noData')} />
        <Info label={tr('mods.server')} value={tr('mods.unknown')} />
        <Info label={tr('mods.firstOutput')} value={ms(first?.length ? Math.min(...first) : undefined)} />
        <Info label={tr('mods.usageTime')} value={ms(usage?.durationMs)} />
        {retry?.turnId === turn && <Info label={tr('mods.event.retry')} value={retry.attempt?.toString() ?? tr('mods.noData')} />}
        {outcome && <Info label={tr('mods.event.end')} value={tr(`mods.result.${outcome}`)} />}
      </dl>
    </>}
    <p className="my-1.5 text-label text-fg-muted">{tr('mods.lifecycle')}</p>
    {!!notes.length && <ol aria-label={tr('mods.events')} className="max-h-44 overflow-y-auto border-l border-line pl-2 text-meta">
      {[...notes].reverse().map((e, index) => <li key={e.turn + ':' + e.kind + ':' + (e.id ?? e.at) + ':' + (notes.length - index)}
        className="flex flex-wrap items-baseline justify-between gap-x-1 py-0.5">
        <span className={e.kind === 'error' ? 'text-danger' : 'text-fg-secondary'}>{tr(`mods.event.${e.kind}`)}</span>
        <time title={e.turn} className="font-mono text-label text-fg-muted">{time(e.at)}</time>
        {noteText(e) && <span title={e.kind === 'counters' ? tr('mods.tokens') : undefined} className="w-full break-all font-mono text-fg">{noteText(e)}</span>}
      </li>)}
    </ol>}
  </Section>
}
