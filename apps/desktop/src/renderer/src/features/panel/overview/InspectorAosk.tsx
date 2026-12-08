import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { Network, ShieldAlert } from 'lucide-react'
import { Button, CopyButton } from '@/ui'
import type { AoskInspectorReading } from '../../../../../shared/types/aosk-inspector'
import { tr, type TranslationKey } from '@/i18n/core'
import { ConfirmDialog } from '@/ui/ConfirmDialog'
import { NOTE, Pill, Section } from './Section'
import { useEngineState } from '@/features/engine'
import { machineOf } from '@/features/machines/store'
import { forwardSupervisionDraft, useSupervisionProjection } from '@/features/session/aosk/Projection'
import { SupervisionAlert } from '@/features/session/aosk/SupervisionAlert'
import { EvidenceLink } from '@/features/session/aosk/EvidenceLink'
import { aoskModelLabel } from '@/features/session/aosk/modelIdentity'
import { incidentLevel, incidentsForTurn, type SupervisionIncident } from '../../../../../shared/aosk/assessment/incidents'
import type { MonitorRecord, Report } from '../../../../../shared/aosk/assessment/record'
import { aiMessages } from '../../../../../shared/i18n/aiMessages'
import type { AoskScopeBinding } from '../../../../../shared/aosk/assessment/write-observation'
import type { AoskCallReceipt, AoskCorrectionReceipt, AoskSupervisionPolicy } from '../../../../../shared/types/aosk-storage'
import { navigateToItem } from '@/features/search/navigation'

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
  <div key={label} className="flex flex-wrap items-baseline justify-between gap-x-3 py-0.5">
    <dt className="max-w-full text-fg-muted">{label}</dt>
    <dd className="ml-auto min-w-0 max-w-full text-right [overflow-wrap:anywhere] text-fg">{value}</dd>
  </div>
)

export function InspectorAosk({ active, sessionId }: { active: boolean; sessionId: string }) {
  return active ? <AoskCard sessionId={sessionId} supervisor={false} /> : null
}
export function InspectorSupervisor({ active, sessionId }: { active: boolean; sessionId: string }) {
  return active ? <AoskCard key={sessionId} sessionId={sessionId} supervisor /> : null
}

export function latestRoleCalls(calls: AoskCallReceipt[], userItemId?: string) {
  const latest = new Map<AoskCallReceipt['role'], AoskCallReceipt>()
  for (const call of calls) {
    if (!userItemId || call.userItemId !== userItemId) continue
    const prior = latest.get(call.role)
    if (!prior || call.startedAt >= prior.startedAt) latest.set(call.role, call)
  }
  return [...latest.values()]
}

export function callStatus(call: AoskCallReceipt): TranslationKey {
  if (call.status === 'running' && call.checkpoint) return `aosk.call.${call.checkpoint}`
  if (call.status === 'failed') {
    if (call.failureStage === 'parse') return 'aosk.call.parse'
    if (call.problem === 'timeout') return 'aosk.call.timeout'
    if (call.problem === 'model' || call.problem === 'route') return 'aosk.call.unavailable'
  }
  return `aosk.call.${call.status}`
}

function missingRoute(report: Report) {
  return report.issue === 'route_unavailable' || (
    [aiMessages['aoskRoute.modelUnknown'].zh, aiMessages['aoskRoute.modelUnknown'].en].some(label => label === report.model)
    && report.entries.some(entry => entry.origin === 'record' && entry.kind === 'failure' && !entry.receipt)
  )
}

function AoskCard({ sessionId, supervisor }: { sessionId: string; supervisor: boolean }) {
  const data = useContext(Reading)
  const nativeState = useEngineState(s => s.snapshots[sessionId]?.state)
  const userItemId = useEngineState(s => s.snapshots[sessionId]?.items.findLast(i => i.kind === 'user' && i.mode !== 'guidance')?.id)
  const lastFinding = useEngineState(s => supervisor && userItemId ? s.snapshots[sessionId]?.items.findLast(i => i.kind === 'aosk' && i.userItemId === userItemId
    && (i.role === 'supervise' || i.role === 'judge' || i.role === 'review' || i.role === 'distill')) : undefined)
  const liveRecord = useSupervisionProjection(sessionId)
  const incidents = liveRecord ? incidentsForTurn(liveRecord, userItemId) : []
  const actionable = incidents.filter(i => i.level >= 2 && incidentLevel(i.entry) >= 2 && i.state !== 'resolved')
    .sort((a, b) => b.level - a.level || b.lastAt - a.lastAt)
  const needsAttention = actionable.length
  const [open, setOpen] = useState(false)
  const api = supervisor && machineOf(sessionId) === 'local' ? window.pixelsky?.aosk : undefined
  const [calls, setCalls] = useState<AoskCallReceipt[]>()
  const [callError, setCallError] = useState('')
  useEffect(() => {
    if (!api) return
    let active = true
    let timer: ReturnType<typeof setTimeout>
    const read = async () => {
      try {
        const saved = await api.calls(sessionId, open)
        if (active) { setCalls(saved); setCallError('') }
      } catch (reason) {
        if (active) { setCalls(undefined); setCallError(String(reason)) }
      } finally {
        if (active) timer = setTimeout(read, 2500)
      }
    }
    void read()
    return () => { active = false; clearTimeout(timer) }
  }, [api, sessionId, open])
  const roleCalls = latestRoleCalls(calls ?? [], userItemId)
  const id = supervisor ? 'supervisor' : 'aosk'
  const confirmed = data !== 'syncing' && data.status === 'confirmed' ? data : null
  const task = confirmed?.task
  const currentReports = liveRecord?.reports.filter(report => liveRecord.task
    ? report.taskId === liveRecord.task.id && report.planRevision === liveRecord.task.revision
    : !!userItemId && report.userItemId === userItemId) ?? []
  const supervisorCall = roleCalls.find(call => call.role === 'supervise')
  const claim = liveRecord?.backgroundClaim
  const claimTime = claim?.at ?? 0
  const queued = claim && claimTime > 0 && !roleCalls.some(call => call.role === claim.role && call.startedAt >= claimTime) ? claim.role : null
  const unavailable = currentReports.filter((report, i) => {
    if (!missingRoute(report) || currentReports.slice(i + 1).some(next => next.role === report.role && next.model !== 'L0')) return false
    const call = roleCalls.find(row => row.role === report.role)
    return !call || (report.issue === 'route_unavailable' && report.at > (call.settledAt ?? call.startedAt))
  })
  const unavailableRoles = new Set(unavailable.map(report => report.role))
  const nativeFinding = lastFinding?.kind === 'aosk' ? lastFinding : undefined
  const headline = actionable[0]
    ? actionable[0].entry.assessment?.title || actionable[0].entry.finding?.recommendation || tr('aosk.alert.title')
    : nativeFinding?.title?.trim() || nativeFinding?.recommendation?.trim()
  const budgetFallback = confirmed?.supervise && liveRecord?.task?.budget != null
  const status = data === 'syncing' ? tr('overview.aosk.syncing')
    : data.status === 'unavailable' ? tr('overview.aosk.unavailable')
      : tr(confirmed && !supervisor ? 'overview.aosk.noTask' : 'overview.aosk.noRecord')
  const running = nativeState === 'running' || nativeState === 'waiting'
  const taskLabel = task ? tr(TASK[task.state] ?? 'overview.aosk.unavailable') : running ? tr('overview.nativeWork') : status
  const supervisorLabel = confirmed ? enabledLabel(confirmed.supervise) : status
  const summary = supervisor
    ? [queued === 'supervise' ? tr('aosk.call.queued') : unavailableRoles.has('supervise') ? tr('aosk.call.unavailable') : supervisorCall
      ? [supervisorCall.reportedModel, tr(callStatus(supervisorCall))].filter(Boolean).join(' · ')
      : budgetFallback ? tr('aosk.call.degraded') : supervisorLabel,
      needsAttention ? tr('overview.aosk.findings', { n: needsAttention }) : null].filter(Boolean).join(' · ')
    : task ? taskLabel + ' · ' + task.verified + '/' + task.total : taskLabel
  return (
    <Section id={id} icon={supervisor ? ShieldAlert : Network}
      title={tr(supervisor ? 'overview.aosk.supervisor' : 'overview.aosk.orchestration')}
      summary={summary} tone={supervisor && needsAttention ? 'warn' : undefined} attention={supervisor && needsAttention > 0}>
      {supervisor ? <>
        <div className="mb-1 flex flex-wrap gap-1">
          {api && <Button variant={needsAttention ? "primary" : "outline"} className="h-auto min-h-7 whitespace-normal px-2 py-1 text-meta"
            onClick={() => setOpen(true)} aria-haspopup="dialog">{tr('aosk.details.title')}</Button>}
          {!api && lastFinding?.kind === "aosk" && <Button variant="outline" className="h-auto min-h-7 whitespace-normal px-2 py-1 text-meta"
            onClick={() => navigateToItem(sessionId, lastFinding.id)}>{tr('aosk.details.openMessage')}</Button>}
        </div>
        <dl className="text-meta">
          {queued && row(tr(queued === 'supervise' ? 'aosk.details.semantic' : 'aoskRoute.distill'), tr('aosk.call.queued'))}
          {queued !== 'supervise' && !unavailableRoles.has('supervise') && !supervisorCall && row(tr('aosk.details.semantic'),
            confirmed?.supervise && calls ? tr(budgetFallback ? 'aosk.call.degraded' : 'aosk.call.waiting') : supervisorLabel)}
          {queued !== 'distill' && !unavailableRoles.has('distill') && !roleCalls.some(call => call.role === 'distill') && confirmed && row(tr('aoskRoute.distill'),
            confirmed.distill && calls ? tr('aosk.call.waiting') : enabledLabel(confirmed.distill))}
          {unavailable.filter(report => report.role !== queued).map(report => row(tr(report.role === 'supervise' ? 'aosk.details.semantic' : `aoskRoute.${report.role}`), tr('aosk.call.unavailable')))}
          {roleCalls.filter(call => call.role !== queued && !unavailableRoles.has(call.role)).map(call =>
            row(tr(call.role === 'supervise' ? 'aosk.details.semantic' : `aoskRoute.${call.role}`), [call.reportedModel, tr(callStatus(call))].filter(Boolean).join(' · ')))}
          {confirmed?.rules && row(tr('aosk.message.rule'), [time(confirmed.rules.at), tr('aosk.details.ruleCounts',
            { evidence: confirmed.rules.evidenceCount, findings: confirmed.rules.findingCount })].join(' · '))}
          {!api && lastFinding?.kind === 'aosk' && row(tr('overview.aosk.latestReport'),
            [lastFinding.model, time(lastFinding.at)].filter(Boolean).join(' · '))}
          {callError && row(tr('overview.aosk.latestReport'), tr('overview.aosk.unavailable'))}
        </dl>
        {headline && <p className={'line-clamp-2 py-1 text-meta [overflow-wrap:anywhere] ' + (needsAttention ? 'text-warn-fg' : 'text-fg-secondary')}>{headline}</p>}
        {open && api && <AuditDetails sessionId={sessionId} userItemId={userItemId} record={liveRecord} incidents={incidents}
          calls={calls} callError={callError} onClose={() => setOpen(false)} />}
      </> : confirmed && task ? (
        <>
          <p className={NOTE}>{tr('overview.aosk.source', { time: time(confirmed.updatedAt) })}</p>
          <dl>
            {row(tr('overview.inspectorGoal'), task.goal)}
            {row(tr('overview.aosk.mode'), tr(MODE[task.mode] ?? 'overview.aosk.unavailable'))}
            {row(tr('overview.aosk.version'), task.revision)}
            {row(tr('overview.aosk.stages'), summary)}
            {task.current && row(tr('overview.aosk.current'), task.current.title + ' · ' + tr(TASK[task.current.state] ?? 'overview.aosk.unavailable'))}
            {row(tr('overview.aosk.budget'), tokens(task.spent) + ' / ' + tokens(task.budget))}
            {row(tr('overview.inspectorCheckpoints'), task.checkpoint ? time(task.checkpoint.at) + ' · v' + task.checkpoint.revision : tr('overview.ctxUnreported'))}
          </dl>
        </>
      ) : <p className={NOTE}>{taskLabel}{confirmed && <> · {tr('overview.aosk.openConsoleHint')}</>}</p>}
    </Section>
  )
}

function AuditList<T>({ title, rows, render }: { title: string; rows: readonly T[]; render: (row: T) => ReactNode }) {
  const [limit, setLimit] = useState(16)
  return <details>
    <summary className="cursor-pointer text-fg">{title}</summary>
    {rows.slice(0, limit).map(render)}
    {rows.length > limit && <Pill onClick={() => setLimit(n => n + 16)}>{tr('aosk.next')}</Pill>}
  </details>
}

function PathFindings({ sessionId, incidents }: { sessionId: string; incidents: SupervisionIncident[] }) {
  const paths = incidents.filter(incident => incident.entry.write)
  if (!paths.length || !window.pixelsky?.aosk) return null
  return <details className="mt-2 border-t border-line-subtle pt-1">
    <summary className="cursor-pointer rounded-md px-2 py-1 text-fg-secondary hover:bg-hover">
      {tr('aosk.recheck.paths', { n: paths.length })}
    </summary>
    <ul className="px-2">
      {paths.map(incident => <PathFinding key={incident.id} sessionId={sessionId} incident={incident} />)}
    </ul>
  </details>
}

function PathFinding({ sessionId, incident }: { sessionId: string; incident: SupervisionIncident }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [receipt, setReceipt] = useState<{ previousAt?: number; verified: boolean; marked: boolean }>()
  // Use the IPC result until the projection publishes a newer persisted receipt.
  const fresh = receipt && receipt.previousAt === incident.recheckedAt ? receipt : undefined
  const verified = fresh?.verified ?? incident.recheckVerified
  const marked = incident.falsePositiveAt !== undefined || fresh?.marked === true
  const recheck = async (mark: boolean) => {
    setBusy(true)
    setError('')
    try {
      const result = await window.pixelsky!.aosk.recheck(sessionId, incident.id, mark)
      setReceipt({ previousAt: incident.recheckedAt, verified: result, marked: marked || mark })
      window.dispatchEvent(new CustomEvent('pixelsky:aosk-rechecked', { detail: sessionId }))
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBusy(false)
    }
  }
  return <li className="space-y-1 border-b border-line-subtle py-1.5 text-meta last:border-b-0">
    <div className="flex min-w-0 items-center gap-2 text-fg">
      <span className="shrink-0">L{incident.level}</span>
      {incident.entry.write && <>
        <code className="min-w-0 flex-1 truncate" title={incident.entry.write.actual ?? incident.entry.write.display}>{incident.entry.write.display}</code>
        <CopyButton text={incident.entry.write.actual ?? incident.entry.write.display} iconOnly />
      </>}
    </div>
    <div className="flex flex-wrap gap-1">
      <Pill disabled={busy} onClick={() => void recheck(false)}>{tr('aosk.recheck.run')}</Pill>
      <Pill disabled={busy || marked} onClick={() => void recheck(true)}>{tr('aosk.recheck.mark')}</Pill>
    </div>
    <div role="status" className="break-words text-fg-secondary">
      {marked && <p>{tr('aosk.recheck.marked')}</p>}
      {busy ? tr('aosk.recheck.running') : <>
        {verified !== undefined && tr(verified ? 'aosk.checked' : 'aosk.recheck.unverified')}
        {!fresh && incident.recheckedAt !== undefined && <>
          {verified === undefined ? tr('aosk.recheck.run') : ''} · {time(incident.recheckedAt)}
        </>}
      </>}
      {error && <p className="text-danger">{error}</p>}
    </div>
  </li>
}

const field = 'min-w-0 max-w-full rounded-md border border-line-subtle bg-app px-2 py-1 text-meta'

export function AuditDetails({ sessionId, userItemId, record, incidents, calls, callError, onClose }: {
  sessionId: string; userItemId?: string; record?: MonitorRecord; incidents: SupervisionIncident[]
  calls?: AoskCallReceipt[]; callError: string; onClose: () => void
}) {
  const api = window.pixelsky!.aosk
  const [corrections, setCorrections] = useState<AoskCorrectionReceipt[]>()
  const [scope, setScope] = useState<AoskScopeBinding>()
  const [policy, setPolicy] = useState<AoskSupervisionPolicy>()
  const [budget, setBudget] = useState('')
  const [error, setError] = useState('')
  const cwd = useEngineState(s => s.snapshots[sessionId]?.record.cwd)
  useEffect(() => {
    let active = true
    const fail = (reason: unknown) => { if (active) setError(String(reason)) }
    let timer: ReturnType<typeof setTimeout>
    const refresh = async () => {
      try {
        const actions = await api.corrections(sessionId)
        if (active) setCorrections(actions)
      } catch (reason) { fail(reason) }
      finally { if (active) timer = setTimeout(refresh, 2500) }
    }
    void Promise.all([api.workspace(sessionId), api.policy(sessionId)]).then(([binding, settings]) => {
      if (active) { setScope(binding); setPolicy(settings); setBudget(settings.tokenBudget?.toString() ?? '') }
    }).catch(fail)
    void refresh()
    return () => { active = false; clearTimeout(timer) }
  }, [api, sessionId])
  const bind = (kind: 'workspace' | 'grant' | 'clear') => {
    setError('')
    void api?.bindWorkspace(sessionId, kind).then(setScope).catch(reason => setError(String(reason)))
  }
  const save = (next: AoskSupervisionPolicy) => {
    setError('')
    void api?.setPolicy(sessionId, next).then(setPolicy).catch(reason => setError(String(reason)))
  }
  const jump = (id: string) => { onClose(); requestAnimationFrame(() => navigateToItem(sessionId, id)) }
  return <ConfirmDialog title={tr('aosk.details.title')} busy={false} hideConfirm wide
    confirmLabel={tr('aosk.close')} cancelLabel={tr('aosk.close')} onCancel={onClose} onConfirm={onClose}
    description={<div className="min-w-0 space-y-3 [overflow-wrap:anywhere]">
      {error && <p role="status" className="break-words text-danger">{error}</p>}
      {record && <SupervisionAlert id={sessionId} record={record} userItemId={userItemId} reveal={onClose}
        onForward={draft => { onClose(); forwardSupervisionDraft(sessionId, draft) }} />}
      <PathFindings sessionId={sessionId} incidents={incidents} />
      {record && <AuditList title={tr('aosk.details.history')} rows={record.reports.toReversed().filter(report => missingRoute(report)
        || report.entries.some(entry => !entry.receipt && (entry.assessment || entry.finding || entry.origin === 'model')))}
        render={report => {
          const assessments = report.entries.filter(entry => !entry.receipt && (entry.assessment || entry.finding || entry.origin === 'model'))
          return <details key={report.id} className="py-1 text-meta">
            <summary tabIndex={0}>{tr(`aoskRoute.${report.role}`)} · {aoskModelLabel(report)} · {time(report.at)}</summary>
            {missingRoute(report) && <p>{tr('aosk.call.unavailable')}</p>}
            {assessments.map((entry, i) => <div key={i} className="py-1">
              <p>{entry.assessment?.title || entry.text}</p>
              {(entry.assessment?.nextAction || entry.finding?.recommendation) && <p>{entry.assessment?.nextAction || entry.finding?.recommendation}</p>}
              {entry.evidenceIds.map((id, index) => <EvidenceLink key={id} id={id} label={tr('aosk.alert.evidence', { n: index + 1 })}
                goal={report.goal} reports={record.reports} task={record.task} reveal={jump} />)}
            </div>)}
          </details>
        }} />}
      {record && <AuditList title={tr('aosk.details.receipts')} rows={record.reports.toReversed().flatMap(report =>
        report.entries.flatMap((entry, index) => entry.receipt
          || (!missingRoute(report) && entry.origin === 'record' && !entry.finding && !entry.assessment && !entry.write)
          ? [{ report, entry, index }] : []))}
        render={({ report, entry, index }) => {
          return <div key={report.id + ':' + index} className="border-b border-line-subtle py-1 text-meta">
            {entry.receipt ? <p>{tr(`aoskRoute.receipt.${entry.receipt}`)}</p>
              : <pre className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{entry.text}</pre>}
            {entry.evidenceIds.map((id, i) => <EvidenceLink key={id} id={id} label={tr('aosk.alert.evidence', { n: i + 1 })}
              goal={report.goal} reports={record.reports} task={record.task} reveal={jump} />)}
          </div>
        }} />}
      <details>
        <summary className="cursor-pointer text-fg">{tr('aosk.details.scope')}</summary>
        <dl className="text-meta">
          {cwd && row(tr('aosk.details.cwd'), cwd)}
          {scope?.workspace && row(tr('aosk.scope.bind'), scope.workspace)}
          {scope?.extraDirs.map((path, i) => <p key={path} className="break-all text-fg-muted">{i + 1}. {path}</p>)}
        </dl>
        <p className={NOTE}>{tr('aosk.scope.engine')}</p>
        <div className="flex flex-wrap gap-1 pt-1">
          <Pill onClick={() => bind('workspace')}>{tr('aosk.scope.bind')}</Pill>
          <Pill onClick={() => bind('grant')}>{tr('aosk.scope.grant')}</Pill>
          {(scope?.workspace || scope?.extraDirs.length) ? <Pill onClick={() => bind('clear')}>{tr('aosk.scope.clear')}</Pill> : null}
        </div>
      </details>
      {policy && <details>
        <summary className="cursor-pointer text-fg">{tr('aosk.details.policy')}</summary>
        <div className="grid gap-1.5 pt-1 text-meta">
          <label className="flex items-center justify-between gap-2">{tr('aosk.details.frequency')}
            <select className={field} value={policy.interval} onChange={e => save({ ...policy, interval: +e.target.value as AoskSupervisionPolicy['interval'] })}>
              {[6, 15, 30, 60].map(seconds => <option key={seconds} value={seconds * 1000}>{seconds} s</option>)}
            </select>
          </label>
          <label className="flex items-center justify-between gap-2">{tr('aosk.details.threshold')}
            <select className={field} value={policy.minimumLevel} onChange={e => save({ ...policy, minimumLevel: +e.target.value as 1 | 2 | 3 })}>
              {[1, 2, 3].map(level => <option key={level} value={level}>L{level}</option>)}
            </select>
          </label>
          <label className="flex items-center justify-between gap-2">{tr('aosk.details.effort')}
            <select className={field} value={policy.effort ?? ''} onChange={e => save({ ...policy, effort: (e.target.value || null) as AoskSupervisionPolicy['effort'] })}>
              <option value="">{tr('aoskRoute.defaultModel')}</option>{['low', 'medium', 'high'].map(value => <option key={value}>{value}</option>)}
            </select>
          </label>
          <form className="flex items-center justify-between gap-2" onSubmit={event => {
            event.preventDefault()
            save({ ...policy, tokenBudget: budget ? Number(budget) : null })
          }}>
            <label htmlFor="aosk-budget">{tr('aosk.details.tokens')}</label>
            <input className={field + ' w-20'} id="aosk-budget" type="number" min={1} step={1} value={budget} onChange={e => setBudget(e.target.value)} />
            <Pill type="submit">{tr('aosk.details.save')}</Pill>
          </form>
          <label><input type="checkbox" checked={policy.automatic} onChange={e => save({ ...policy, automatic: e.target.checked })} />
            {' '}{tr('aosk.details.auto')}</label>
        </div>
      </details>}
      {callError && <p role="status" className="text-danger">{callError}</p>}
      {calls && <AuditList title={tr('aosk.details.calls', { n: calls.length })} rows={calls.toReversed()}
        render={call => <details key={call.id} className="border-b border-line-subtle py-1 text-meta">
          <summary className="cursor-pointer break-words">{tr(`aoskRoute.${call.role}`)} · {aoskModelLabel(call)}
            {' · '}{tr(callStatus(call))}</summary>
          <dl>
            {row(tr('overview.inspectorExecutionModel'), call.requestedModel || tr('overview.ctxUnreported'))}
            {row(tr('overview.inspectorReported'), call.reportedModel || tr('overview.ctxUnreported'))}
            {row(tr('overview.inspectorElapsed'), call.settledAt === undefined ? tr('overview.ctxUnreported') : (call.settledAt - call.startedAt) / 1000 + ' s')}
            {row(tr('overview.inspectorTok'), call.usage
              ? [call.usage.input, call.usage.output, call.usage.cacheRead, call.usage.cacheWrite].map(n => n.toLocaleString()).join(' / ')
              : tr('overview.ctxUnreported'))}
          </dl>
          {call.problem && <p className="break-words text-fg-muted">{call.problem} {call.detail}</p>}
          {call.delivery && <p className="text-fg-muted">{tr(`aosk.delivery.${call.delivery}`)}</p>}
          {call.timeline && <dl>{Object.entries(call.timeline).sort((a, b) => a[1] - b[1]).map(([stage, at]) =>
            row(tr(`aosk.call.${stage as keyof NonNullable<AoskCallReceipt['timeline']>}`), time(at)))}</dl>}
          {call.publicResponse && <details>
            <summary tabIndex={0}>{tr('aosk.details.publicResponse')}</summary>
            <pre className="whitespace-pre-wrap [overflow-wrap:anywhere]">{call.publicResponse}</pre>
          </details>}
          {(call.messageIds ?? (call.messageId ? [call.messageId] : [])).map((id, i, ids) =>
            <Pill key={id} onClick={() => jump(id)}>{tr('aosk.details.openMessage')}{ids.length > 1 ? ` ${i + 1}/${ids.length}` : ''}</Pill>)}
          <code className="text-label text-fg-muted">{call.id}</code>
        </details>} />}
      {corrections && <AuditList title={tr('aosk.details.corrections', { n: corrections.length })} rows={corrections.toReversed()}
        render={receipt => <div key={receipt.id} className="border-b border-line-subtle py-1 text-meta">
          {tr(`aosk.correction.phase.${receipt.phase}`)} · {time(receipt.at)}
          {receipt.verificationIds?.map((id, i) => <Pill key={id} onClick={() => jump(id)}>
            {tr('aosk.alert.evidence', { n: i + 1 })}
          </Pill>)}
        </div>} />}
    </div>} />
}
