import { useEffect, useMemo, useState } from 'react'
import { ChevronDown, ShieldAlert, ShieldCheck } from 'lucide-react'
import { tr } from '@/i18n/core'
import { navigateToItem } from '@/features/search/navigation'
import { alertKey, latestSupervisionReceipt, legacyWriteRefs, supervisionAlerts } from '../../../../../shared/aosk/assessment/alerts'
import type { WriteObservations } from '../../../../../shared/aosk/assessment/write-observation'
import type { AoskEntry } from '../../../../../shared/types/ai'
import type { MonitorRecord, Report } from './record'
import { EvidenceLink } from './EvidenceLink'
import { aoskModelLabel } from './modelIdentity'

const shell = 'min-w-0'
const card = 'group rounded-lg border border-line-subtle bg-surface text-meta'
const heading = 'cursor-pointer list-none rounded-lg px-3 py-1.5 text-fg-secondary hover:bg-hover [&::-webkit-details-marker]:hidden'
const body = 'min-w-0 border-t border-line-subtle px-3'
const chevron = <ChevronDown size={14} aria-hidden="true" className="shrink-0 text-fg-muted group-open:rotate-180" />

const emptyAcknowledgements: ReadonlySet<string> = new Set()

export function SupervisionAlert({ id, record, userItemId, reveal, onForward, initialAcknowledgements }: {
  id: string
  record: MonitorRecord
  userItemId?: string
  reveal?: () => void
  onForward?: (draft: string) => void
  initialAcknowledgements?: ReadonlySet<string>
}) {
  const api = typeof window === 'undefined' ? undefined : window.pixelsky?.aosk
  const [saved, setSaved] = useState<{ id: string; keys: ReadonlySet<string> }>()
  const [error, setError] = useState(false)
  const [legacy, setLegacy] = useState<{ id: string; refs: string[]; observations: WriteObservations }>()
  const refs = useMemo(() => legacyWriteRefs(record, userItemId), [record, userItemId])
  const dismissed = saved?.id === id ? saved.keys : initialAcknowledgements ?? emptyAcknowledgements
  useEffect(() => {
    if (!api) return
    let active = true
    setError(false)
    void api.acknowledgements(id).then(keys => {
      if (active) setSaved({ id, keys: new Set(keys) })
    }).catch(() => {
      if (active) { setSaved({ id, keys: emptyAcknowledgements }); setError(true) }
    })
    return () => { active = false }
  }, [api, id])
  useEffect(() => {
    if (!api || !refs.length) return
    let active = true
    void api.inspectWrites(id, refs).then(observations => {
      if (active) setLegacy({ id, refs, observations })
    }).catch(() => {})
    return () => { active = false }
  }, [api, id, refs])
  const acknowledge = (key: string) => {
    if (!api) return
    setError(false)
    const keys = new Set([...dismissed, key])
    setSaved({ id, keys })
    void api.acknowledge(id, key).catch(() => {
      setError(true)
      setSaved(previous => previous?.id === id
        ? { id, keys: new Set([...previous.keys].filter(value => value !== key)) }
        : previous)
    })
  }
  if (api && saved?.id !== id) return null
  const alerts = supervisionAlerts(record, userItemId, dismissed,
    api ? legacy?.id === id && legacy.refs === refs ? legacy.observations : {} : undefined)
    .filter(({ entry }) => !entry.receipt && (entry.origin === 'model' || entry.finding || entry.assessment || entry.write))
  const jump = (target: string) => {
    reveal?.()
    requestAnimationFrame(() => navigateToItem(id, target))
  }
  const evidence = (refs: readonly string[], report: Report) => (
    <div className="flex flex-wrap gap-1">
      {[...new Set(refs)].map((ref, i) => (
        <EvidenceLink key={ref} id={ref} label={tr('aosk.alert.evidence', { n: i + 1 })}
          goal={report.goal} reports={record.reports} task={record.task} reveal={jump} />
      ))}
    </div>
  )

  const forward = (entry: AoskEntry) => {
    const detail = [entry.assessment?.title || entry.text, entry.assessment?.nextAction || entry.finding?.recommendation]
      .filter(Boolean).join('\n').slice(0, 2200)
    onForward?.(tr('aosk.alert.draft', { detail }))
  }
  const draftAction = (entry: AoskEntry) => onForward && (
    <button type="button" data-aosk-forward onClick={() => forward(entry)}
      className="press ml-auto rounded-md bg-accent-soft px-2 py-1 text-accent-fg hover:bg-hover">
      {tr('aosk.alert.toDraft')}
    </button>
  )

  if (alerts.length) {
    return (
      <aside data-aosk-alert className={shell} aria-label={tr('aosk.alert.title')} aria-live="polite">
        <details open className={card}>
          <summary tabIndex={0} className={heading}>
            <span className="flex min-w-0 items-center gap-2">
              <ShieldAlert size={14} aria-hidden="true" className="shrink-0 text-warn-fg" />
              <span className="min-w-0 flex-1 font-medium text-fg">{tr('aosk.details.actions')}</span>
              <span className="rounded-full bg-warn/10 px-1.5 text-label tabular-nums text-warn-fg">{alerts.length}</span>
              {chevron}
            </span>
          </summary>
          <div className={body}>
            {error && <p role="status" className="py-1 text-danger">{tr('aosk.alert.ackError')}</p>}
            {alerts.map(({ entry, key, report, incident }) => (
              <article key={key} className="space-y-1.5 border-b border-line-subtle py-2 last:border-b-0">
                <p className="whitespace-pre-wrap [overflow-wrap:anywhere] text-fg">{entry.assessment?.title || entry.text}</p>
                {incident && incident.count > 1 && <p className="text-fg-muted">
                  {tr('aosk.alert.repeated', { n: incident.count })} · {new Date(incident.firstAt).toLocaleTimeString()}
                  {' – '}{new Date(incident.lastAt).toLocaleTimeString()}
                </p>}
                {(entry.assessment?.nextAction || entry.finding?.recommendation) && (
                  <p className="[overflow-wrap:anywhere] text-fg-muted">{entry.assessment?.nextAction || entry.finding?.recommendation}</p>
                )}
                <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                  {evidence(entry.evidenceIds, report)}
                  {draftAction(entry)}
                  {api && <button type="button" className="press rounded-md px-1.5 py-1 text-fg-muted hover:bg-hover hover:text-fg"
                    onClick={() => acknowledge(key)}>{tr('aosk.alert.dismiss')}</button>}
                </div>
              </article>
            ))}
          </div>
        </details>
      </aside>
    )
  }

  const receipt = latestSupervisionReceipt(record, userItemId)
  if (!receipt) return null
  const modelEntries = receipt.entries.filter(entry => entry.origin === 'model' && !entry.receipt)
  const entries = modelEntries.filter(entry => !dismissed.has(alertKey(record, receipt, entry))
    && !record.incidents?.some(incident => incident.entry.text === entry.text && incident.reportId === receipt.id
      && dismissed.has(incident.id)))
  if (modelEntries.length && !entries.length) return null
  const preview = entries.find(e => e.kind === 'risk' || e.kind === 'failure') ?? entries[0]
  const stamp = new Date(receipt.at)
  return (
    <aside data-aosk-receipt className={shell} aria-label={tr('aosk.receipt.title')} aria-live="polite">
      <details className={card} key={receipt.id}>
        <summary tabIndex={0} className={heading}>
          <span className="flex min-w-0 items-center gap-2">
            <ShieldCheck size={14} aria-hidden="true" className="shrink-0 text-accent-fg" />
            <span className="shrink-0 font-medium text-fg">{tr('aosk.receipt.title')}</span>
            <span className="min-w-0 flex-1 truncate">{aoskModelLabel(receipt)}</span>
            <time className="shrink-0 text-fg-muted" dateTime={stamp.toISOString()}>
              {stamp.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
            </time>
            {chevron}
          </span>
        </summary>
        <div className={body}>
          {entries.slice(0, 8).map((entry, index) => (
            <div key={index} className="space-y-1.5 border-b border-line-subtle py-2 last:border-b-0">
              <p className="whitespace-pre-wrap [overflow-wrap:anywhere] text-fg">{entry.assessment?.title || entry.text}</p>
              <div className="flex flex-wrap items-center justify-between gap-2">
                {evidence(entry.evidenceIds, receipt)}
                {draftAction(entry)}
              </div>
            </div>
          ))}
          {!preview && <p className="py-2 text-fg-muted">{tr('aosk.receipt.empty')}</p>}
        </div>
      </details>
    </aside>
  )
}
