import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { Network, ShieldAlert } from 'lucide-react'
import type { AoskInspectorReading } from '../../../../../shared/types/aosk-inspector'
import { tr, type TranslationKey } from '@/i18n/core'
import { useOverviewPrefs } from './overviewPrefs'
import { NOTE, Section } from './Section'

const Reading = createContext<AoskInspectorReading | 'syncing'>('syncing')

export function AoskInspectorSource({ sessionId, enabled, children }: {
  sessionId: string
  enabled: boolean
  children: ReactNode
}) {
  const [current, setCurrent] = useState<{ sessionId: string; value: AoskInspectorReading } | null>(null)
  useEffect(() => {
    if (!enabled) {
      setCurrent(null)
      return
    }
    let active = true
    const publish = (value: AoskInspectorReading) => {
      if (active) setCurrent({ sessionId, value })
    }
    const bridge = window.pixelsky?.aoskInspector
    if (!bridge) {
      publish({ status: 'unavailable' })
      return
    }
    const token = crypto.randomUUID()
    const off = bridge.onReading((key, value) => {
      if (key === token) publish(value)
    })
    void bridge.subscribe(sessionId, token, true).catch(() => publish({ status: 'unavailable' }))
    return () => {
      active = false
      off()
      void bridge.subscribe(sessionId, token, false).catch(() => {})
    }
  }, [sessionId, enabled])
  return <Reading.Provider value={enabled && current?.sessionId === sessionId ? current.value : 'syncing'}>{children}</Reading.Provider>
}

const TASK: Record<string, TranslationKey> = {
  ready: 'overview.aosk.ready', running: 'overview.aosk.running', paused: 'overview.aosk.paused',
  awaiting_verification: 'overview.aosk.awaiting', failed: 'overview.aosk.failed',
  cancelled: 'overview.aosk.cancelled', completed: 'overview.aosk.completed', unconfirmed: 'overview.aosk.awaiting',
}
const MODE: Record<string, TranslationKey> = {
  automatic: 'overview.aosk.automatic', hybrid: 'overview.aosk.hybrid', staged: 'overview.aosk.staged',
}
const time = (at: number | null) => at === null ? tr('overview.ctxUnreported') : new Date(at).toLocaleTimeString()
const tokens = (n: number | null) => n === null ? tr('overview.ctxUnreported') : n.toLocaleString()
const enabledLabel = (on: boolean) => tr(on ? 'overview.aosk.enabled' : 'overview.aosk.disabled')
const row = (label: string, value: ReactNode) => (
  <div key={label} className="flex items-baseline justify-between gap-3 py-0.5">
    <dt className="shrink-0 text-fg-muted">{label}</dt>
    <dd className="min-w-0 text-right break-words text-fg">{value}</dd>
  </div>
)

export function InspectorAosk({ active }: { active: boolean }) {
  return active ? <AoskCard supervisor={false} /> : null
}
export function InspectorSupervisor({ active }: { active: boolean }) {
  return active ? <AoskCard supervisor /> : null
}

function AoskCard({ supervisor }: { supervisor: boolean }) {
  const data = useContext(Reading)
  const id = supervisor ? 'supervisor' : 'aosk'
  const pinned = useOverviewPrefs().pinned?.includes(id)
  const confirmed = data !== 'syncing' && data.status === 'confirmed' ? data : null
  const task = confirmed?.task
  const report = confirmed?.supervision
  const refinement = confirmed?.refinement
  if (!pinned && (data !== 'syncing' && data.status === 'none'
    || confirmed && (supervisor ? !report && !refinement && !confirmed.supervise && !confirmed.distill : !task))) return null
  const status = data === 'syncing' ? tr('overview.aosk.syncing')
    : data.status === 'unavailable' ? tr('overview.aosk.unavailable')
      : tr('overview.aosk.noRecord')
  const taskLabel = task ? tr(TASK[task.state] ?? 'overview.aosk.unavailable') : status
  const summary = supervisor
    ? report ? tr('overview.aosk.findings', { n: report.findings }) : confirmed ? enabledLabel(confirmed.supervise) : status
    : task ? taskLabel + ' · ' + task.verified + '/' + task.total : status
  return (
    <Section id={id} icon={supervisor ? ShieldAlert : Network}
      title={tr(supervisor ? 'overview.aosk.supervisor' : 'overview.aosk.orchestration')}
      summary={summary} tone={supervisor && report?.needsUser ? 'warn' : undefined}
      attention={supervisor && !!report?.needsUser}>
      {confirmed && (supervisor || task) ? (
        <>
          <p className={NOTE}>{tr('overview.aosk.source', { time: time(confirmed.updatedAt) })}</p>
          {supervisor ? <dl>
            {row(tr('overview.aosk.supervisor'), enabledLabel(confirmed.supervise))}
            {row(tr('overview.aosk.distill'), enabledLabel(confirmed.distill))}
            {row(tr('overview.aosk.latestReport'), report ? report.model + ' · ' + time(report.at) : tr('overview.ctxUnreported'))}
            {report && row(tr('overview.aosk.needsUser'), report.needsUser)}
            {refinement && row(tr('overview.aosk.latestRefine'), refinement.model + ' · ' + time(refinement.at))}
          </dl> : task && <dl>
            {row(tr('overview.inspectorGoal'), task.goal)}
            {row(tr('overview.aosk.mode'), tr(MODE[task.mode] ?? 'overview.aosk.unavailable'))}
            {row(tr('overview.aosk.version'), task.revision)}
            {row(tr('overview.aosk.stages'), summary)}
            {task.current && row(tr('overview.aosk.current'), task.current.title + ' · ' + tr(TASK[task.current.state] ?? 'overview.aosk.unavailable'))}
            {row(tr('overview.aosk.budget'), tokens(task.spent) + ' / ' + tokens(task.budget))}
            {row(tr('overview.inspectorCheckpoints'), task.checkpoint ? time(task.checkpoint.at) + ' · v' + task.checkpoint.revision : tr('overview.ctxUnreported'))}
          </dl>}
        </>
      ) : <p className={NOTE}>{status}</p>}
    </Section>
  )
}
