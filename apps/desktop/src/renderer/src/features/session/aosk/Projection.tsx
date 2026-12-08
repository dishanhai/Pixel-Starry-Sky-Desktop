import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { Item, SessionSnapshot } from '@pixelsky/protocol'
import { tr } from '@/i18n/core'
import { navigateToItem } from '@/features/search/navigation'
import type { MonitorRecord } from './record'
import { TraceList } from './TraceList'
import { EvidenceLink } from './EvidenceLink'
import { SupervisionMessage } from './SupervisionMessage'

export type View = 'minimal' | 'digest' | 'standard' | 'full' | 'monitor'
const listeners = new Set<() => void>()
const displays = new Map<string, { mode: View; record: MonitorRecord }>()
const draftTargets = new Map<string, (draft: string) => void>()
const subscribe = (cb: () => void) => {
  listeners.add(cb)
  return () => void listeners.delete(cb)
}
export function publishProjection(id: string, mode: View, record: MonitorRecord) {
  displays.set(id, { mode, record })
  listeners.forEach(cb => cb())
}
export function clearProjection(id: string) {
  if (displays.delete(id)) listeners.forEach(cb => cb())
}
export function useSupervisionProjection(id: string) {
  return useSyncExternalStore(subscribe, () => displays.get(id))?.record
}
export const forwardSupervisionDraft = (id: string, draft: string) => draftTargets.get(id)?.(draft)
export function TranscriptProjection({
  snapshot,
  children,
  onForward,
}: {
  snapshot: SessionSnapshot | null
  children: ReactNode
  onForward?: (draft: string) => void
}) {
  const id = snapshot?.record.id
  useEffect(() => {
    if (!id || !onForward) return
    draftTargets.set(id, onForward)
    return () => { if (draftTargets.get(id) === onForward) draftTargets.delete(id) }
  }, [id, onForward])
  const entry = useSyncExternalStore(subscribe, () => (id ? displays.get(id) : undefined))
  const [count, setCount] = useState(24)
  const area = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  useEffect(() => {
    if (follow.current && area.current) area.current.scrollTop = area.current.scrollHeight
  }, [entry?.record, snapshot?.items.length])
  if (!entry || !snapshot || !id) return children
  if (entry.mode === 'standard' || snapshot.pending.length) return children
  if (entry.mode === 'full')
    return (
      <>
        {children}
        <TraceList sessionId={id} />
      </>
    )
  const { mode, record } = entry
  const rows = record.reports.flatMap(report =>
    report.entries
      .filter(
        e => !e.receipt && (e.origin === 'model' || !!e.finding || !!e.write) && (
          e.kind === 'risk' ||
          e.kind === 'failure' ||
          (mode === 'minimal'
            ? ['verified', 'decision'].includes(e.kind)
            : mode === 'digest'
              ? report.role === 'distill'
              : ['supervise', 'judge', 'review'].includes(report.role))),
      )
      .map((e, i) => ({
        key: report.id + ':' + i,
        kind: e.kind,
        text: e.text,
        refs: e.evidenceIds,
        at: report.at,
        goal: report.goal,
      })),
  )
  const critical = snapshot.items.filter((item): item is Extract<Item, { kind: 'aosk' }> => item.kind === 'aosk' && item.level === 3)
  const reveal = (ref?: string) => {
    publishProjection(id, 'standard', record)
    window.dispatchEvent(new CustomEvent('pixelsky:aosk-standard', { detail: id }))
    if (ref) navigateToItem(id, ref)
  }
  return (
    <>
    <div
      ref={area}
      className="conversation-scroller selectable min-h-0 flex-1 overflow-auto bg-app"
      onScroll={e => {
        const v = e.currentTarget
        follow.current = v.scrollHeight - v.scrollTop - v.clientHeight < 60
      }}
    >
      <div className="conversation-inset conversation-reading flex flex-col gap-3 py-5">
        <button
          type="button"
          className="self-start rounded px-2 py-1 text-meta text-accent-fg hover:bg-hover"
          onClick={() => reveal()}
        >
          {tr('aosk.standard')} ↗
        </button>
        {critical.map(item => <SupervisionMessage key={item.id} item={item} sessionId={id} />)}
        {rows.length > count && (
          <button
            type="button"
            className="text-meta text-fg-secondary"
            onClick={() => {
              follow.current = false
              setCount(n => n + 24)
            }}
          >
            {tr('aosk.next')}
          </button>
        )}
        {rows.slice(-count).map(r => (
          <article key={r.key} className="rounded-lg border border-line-card bg-surface p-3">
            <header className="text-meta text-fg-muted">
              {new Date(r.at).toLocaleTimeString()} · {tr(`aosk.entry.${r.kind}`)}
            </header>
            <p className="whitespace-pre-wrap break-words text-ui">{r.text}</p>
            {r.refs.map(ref => (
              <EvidenceLink
                key={ref}
                id={ref}
                goal={r.goal}
                reports={record.reports}
                task={record.task}
                reveal={reveal}
              />
            ))}
          </article>
        ))}
        {!rows.length && !critical.length && <p className="text-meta text-fg-muted">{tr('aosk.unknown')}</p>}
      </div>
    </div>
    </>
  )
}
