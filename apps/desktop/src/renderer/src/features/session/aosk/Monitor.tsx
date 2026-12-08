import {
  Activity,
  ChevronDown,
  ListTree,
  Pause,
  Play,
  ScanLine,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react'
import { Popover, cn } from '@/ui'
import { tr } from '@/i18n/core'
import { navigateToItem } from '@/features/search/navigation'
import { specification, transition, type Mode } from '../../../../../shared/aosk'
import { AoskRoutes } from '../AoskRoutes'
import { ExecutionRouteEditor } from './ExecutionRoute'
import { PlanChoices, PlanEditor } from './PlanEditor'
import { EvidenceLink } from './EvidenceLink'
import { DataControls } from './DataControls'
import { TurnControls } from './TurnControls'
import { ChannelHandoff } from './ChannelHandoff'
import { MemoryPicker } from './MemoryPicker'
import { aoskModelLabel } from './modelIdentity'
import { recentEvidence, publicEvidence } from './evidence'
import { incidentsForTurn } from '../../../../../shared/aosk/assessment/incidents'
import type { Action } from './commands'
import type { View } from './Projection'
import { useMonitorController, type MonitorProps } from './useMonitorController'
export type { MonitorRequest } from './useMonitorController'
const views: View[] = ['minimal', 'digest', 'standard', 'full', 'monitor']
const modes: Mode[] = ['automatic', 'hybrid', 'staged']
const label = (mode: Mode) => tr(mode === 'automatic' ? 'aosk.auto' : mode === 'hybrid' ? 'aosk.hybrid' : 'aosk.staged')
const button =
  'press inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-ui text-fg-secondary hover:bg-hover disabled:opacity-40'
const field = 'w-full rounded-md border border-line-card bg-surface px-2 py-1.5 text-ui text-fg'
export function Monitor(props: MonitorProps) {
  const { live, optimizer, text } = props
  const {
    session,
    id,
    open,
    setOpen,
    snap,
    rt,
    task,
    routes,
    execRoute,
    goal,
    setGoal,
    draftReports,
    planText,
    setPlanText,
    memories,
    setMemories,
    planGoal,
    preference,
    setPreference,
    strategy,
    setStrategy,
    mode,
    setMode,
    budget,
    setBudget,
    budgetPolicy,
    setBudgetPolicy,
    view,
    setView,
    details,
    setDetails,
    selected,
    setSelected,
    confirmCancel,
    setConfirmCancel,
    limit,
    setLimit,
    busy,
    trace,
    flight,
    anchor,
    target,
    reviewStage,
    lock,
    changed,
    run,
    numBudget,
    build,
    assess,
    invoke,
  } = useMonitorController(props)
  const act = (name: Action, icon?: React.ReactNode, disabled = false) => (
    <button type="button" className={cn(button, 'min-h-8 whitespace-nowrap border border-line-subtle bg-surface',
      name === 'orchestrate' && 'border-transparent bg-accent-soft text-accent-fg')}
      disabled={disabled} onClick={() => invoke(name)}>
      {icon}
      {tr(`aosk.${name}`)}
    </button>
  )
  const link = (item: string) => (
    <EvidenceLink
      key={item}
      id={item}
      goal={task?.spec.goal ?? target}
      task={task}
      reports={id ? rt.record.reports : draftReports}
      reveal={ref => {
        if (session) {
          setOpen(false)
          setView('standard')
          navigateToItem(session, ref)
        }
      }}
    />
  )
  const allReports = (id ? rt.record.reports : draftReports)
    .filter(r =>
      view === 'monitor'
        ? ['supervise', 'judge', 'review'].includes(r.role)
        : view === 'digest'
          ? r.role === 'distill'
          : true,
    )
  const showReports = allReports.slice(-limit)
  const successful = task?.stages.filter(s => s.state === 'verified').length ?? 0
  const state = task?.state
  const activeStage = task?.stages.find(s => s.id === rt.record.activeDispatch?.stageId)
  const stateLabel =
    state === 'running' && (!activeStage?.turnId || snap?.turnId !== activeStage.turnId)
      ? tr('aosk.receiptPending')
      : state
        ? tr(`aosk.${state}`)
        : tr('aosk.idle')
  const currentStage =
    task?.stages.find(s => s.state === 'running' || s.state === 'awaiting_verification' || s.state === 'failed') ??
    task?.stages.find(s => s.state === 'pending')
  const userItemId = snap?.items.findLast(item => item.kind === 'user' && item.mode !== 'guidance')?.id
  const lastIncident = incidentsForTurn(rt.record, userItemId).findLast(incident => incident.level === 3
    && incident.state !== 'resolved' && (incident.entry.origin === 'model' || !!incident.entry.finding))
  const active = rt.record.supervise || rt.record.distill || lock
  const rows = open && details ? recentEvidence(snap, undefined, limit + 1) : []
  const more = allReports.length > limit || (view === 'full' && trace.length > limit) ||
    ((view === 'standard' || view === 'full' || view === 'monitor') && rows.length > limit)
  return (
    <>
      <button
        type="button"
        ref={anchor}
        title={tr('aosk.button') + ' · Alt+Shift+M'}
        aria-label={tr('aosk.button')}
        aria-expanded={open}
        onClick={() => setOpen(v => !v)}
        className={cn(button, 'no-drag h-8 shrink-0', active && 'text-accent-fg')}
      >
        <ScanLine size={15} strokeWidth={1.5} />
        <span data-composer-label>{tr('aosk.button')}</span>
      </button>
      <Popover
        open={open}
        anchor={anchor}
        onClose={() => setOpen(false)}
        side="top"
        topInset={48}
        bare
        role="dialog"
        aria-label={tr('aosk.panel')}
        className="@container w-[30rem] max-h-[min(74vh,42rem)] overflow-y-auto overscroll-contain p-0 text-fg [scrollbar-gutter:stable]"
      >
        <div className="sticky top-0 z-10 flex items-center gap-2 border-b border-line-subtle bg-popover px-3 py-2">
          <Activity size={16} className="text-accent-fg" />
          <strong className="min-w-0 flex-1 truncate text-ui">{tr('aosk.panel')}</strong>
          <span className="ml-auto text-meta text-fg-muted" aria-live="polite">
            {busy ? tr(`aoskRoute.${busy}`) : stateLabel}
          </span>
          <button
            type="button"
            autoFocus
            className={button}
            aria-label={tr('aosk.close')}
            title={tr('aosk.close')}
            onClick={() => setOpen(false)}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
        <div className="space-y-3 px-3 py-3">
        {rt.error && (
          <p role="alert" className="my-2 break-words text-meta text-danger">
            {rt.error}
          </p>
        )}
        {!!snap?.pending.length && (
          <p role="alert" className="text-meta text-warn">
            {tr('aosk.approval')} · {snap.pending[0].title}
          </p>
        )}
        {snap?.items.at(-1) &&
          (() => {
            const last = publicEvidence(snap.items.at(-1)!)
            return (
              last?.kind === 'toolFailed' && (
                <p role="alert" className="text-meta text-danger">
                  {tr('aosk.failure')} · {last.text.slice(0, 140)}
                </p>
              )
            )
          })()}
        {task && (
          <div className="my-2">
            <strong className="line-clamp-2 text-ui">{task.spec.goal}</strong>
            {currentStage && currentStage.title !== task.spec.goal && (
              <p className="line-clamp-2 text-meta text-fg-muted">
                {currentStage === activeStage && state === 'running' ? stateLabel : tr(`aosk.${currentStage.state}`)} ·{' '}
                {currentStage.title}
              </p>
            )}
            <div className="mt-1 flex items-center gap-2">
              <progress
                aria-label={tr('aosk.panel')}
                className="h-1.5 flex-1 accent-current text-accent-fg"
                value={successful}
                max={task.stages.length}
              />
              <span className="text-meta">
                {successful} / {task.stages.length}
              </span>
            </div>
          </div>
        )}
        {lastIncident && (
          <p role="status" className="my-1 line-clamp-2 text-meta text-warn">
            {tr('aosk.risk')} · {lastIncident.entry.assessment?.title ?? lastIncident.entry.text}
          </p>
        )}
        {!lock && (
          <label className="grid gap-1 text-meta font-medium text-fg-secondary">
            {tr('aosk.goal')}
            <textarea
              className={cn(field, 'min-h-16 max-h-44 resize-y py-2 font-normal')}
              value={goal}
              placeholder={target || tr('aosk.needGoal')}
              onChange={e => setGoal(e.target.value)}
              rows={2}
            />
          </label>
        )}
        <div className="flex flex-wrap items-center gap-1.5">
          {act('optimize', <Sparkles size={14} />, !text.trim() || optimizer.running)}
          {act('plan', <ListTree size={14} />, !target || (!!session && !rt.ready) || !!busy)}
          {!lock &&
            act('orchestrate', <Play size={14} />, !target || (!!session && !rt.ready) || live.running || !!busy)}
          {lock && state === 'ready' && act('orchestrate', <Play size={14} />, live.running)}
          {lock && (state === 'paused' ? act('resume', <Play size={14} />) : act('pause', <Pause size={14} />))}
        </div>
        {planGoal && !lock && (
          <label className="block text-meta">
            {tr('aosk.planPreview')}
            <textarea rows={4} className={field} value={planText} onChange={e => setPlanText(e.target.value)} />
          </label>
        )}
        {!id && <p className="rounded-md bg-subtle px-2.5 py-2 text-meta text-fg-secondary">{tr(session ? 'aosk.remote' : 'aosk.session')}</p>}
        {id && (
          <>
            <div className="my-2 flex flex-wrap gap-3 border-y border-line-subtle py-2">
              {(['supervise', 'distill'] as const).map(a => (
                <label className="flex items-center gap-1 text-ui" key={a}>
                  <input type="checkbox" checked={rt.record[a]} disabled={!rt.ready} onChange={() => invoke(a)} />
                  {tr(`aosk.${a}`)}
                </label>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <ShieldCheck size={14} />
              <span className="text-meta text-fg-muted">
                {live.sessionEngine?.name || live.engine?.name || tr('aosk.unavailable')} ·{' '}
                {live.execution?.model || live.model || tr('aosk.unavailable')}
              </span>
              <button
                type="button"
                className={cn(button, 'ml-auto')}
                aria-expanded={details}
                onClick={() => setDetails(v => !v)}
              >
                {tr('aosk.detail')}
                <ChevronDown size={14} />
              </button>
            </div>
          </>
        )}
        {!session && (
          <button type="button" className={cn(button, 'w-full justify-between border border-line-subtle')} aria-expanded={details} onClick={() => setDetails(v => !v)}>
            {tr('aosk.config')}
            <ChevronDown size={14} />
          </button>
        )}
        {confirmCancel && (
          <button
            type="button"
            className={cn(button, 'text-danger')}
            onClick={() => {
              setConfirmCancel(false)
              void changed({ type: 'cancel' })
            }}
          >
            {tr('aosk.stopConfirm')}
          </button>
        )}
        {details && (id || !session) && (
          <div className="space-y-3 border-t border-line-subtle pt-3">
            <div data-aosk-settings className="grid grid-cols-1 gap-2 @min-[400px]:grid-cols-2">
            <label className="grid min-w-0 content-start gap-1 text-meta text-fg-secondary">
              <span>{tr('aosk.mode')}</span>
              <select
                className={field}
                value={mode}
                onChange={e => {
                  const v = e.target.value as Mode
                  setMode(v)
                  if (lock) void changed({ type: 'mode', mode: v })
                }}
              >
                {modes.map(m => (
                  <option key={m} value={m}>
                    {label(m)}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid min-w-0 content-start gap-1 text-meta text-fg-secondary">
              <span>{tr('aosk.budget')}</span>
              <div className="flex gap-1">
                <input className={field} inputMode="numeric" value={budget} onChange={e => setBudget(e.target.value)} />
                {lock && (
                  <button
                    type="button"
                    className={button}
                    onClick={() =>
                      run(async () => {
                        await rt.command({ type: 'budget', tokens: numBudget(), policy: budgetPolicy })
                      })
                    }
                  >
                    {tr('aosk.apply')}
                  </button>
                )}
              </div>
            </label>
            </div>
            <ExecutionRouteEditor config={execRoute} task={task} onCommand={c => void changed(c)} />
            <AoskRoutes routes={routes} />
            {!!budget.trim() && (
              <label className="block text-meta">
                {tr('aosk.budgetPolicy')}
                <select
                  className={field}
                  value={budgetPolicy}
                  onChange={e => setBudgetPolicy(e.target.value === 'dispatch' ? 'dispatch' : 'hard')}
                >
                  <option value="hard">{tr('aosk.hardCap')}</option>
                  <option value="dispatch">{tr('aosk.dispatchCap')}</option>
                </select>
                <p>{tr(budgetPolicy === 'hard' ? 'aosk.hardCapHelp' : 'aosk.dispatchCapHelp')}</p>
              </label>
            )}
            {id && (
              <label className="block text-meta">
                {tr('aosk.stageTimeout')}
                <select
                  className={field}
                  value={rt.record.stageTimeout ?? ''}
                  onChange={e => {
                    const minutes = Number(e.target.value) || null
                    run(() => rt.mutate(r => ({ ...r, stageTimeout: minutes })))
                  }}
                >
                  <option value="">{tr('aosk.noTimeout')}</option>
                  {[1, 5, 15, 30, 60].map(n => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {snap && (
              <TurnControls
                onAbandon={async client => {
                  if (!task || !id || !window.pixelsky) throw Error(tr('aosk.stale'))
                  try {
                    await window.pixelsky.aosk.abandon(id, task.id, client, rt.ref.current.revision)
                  } finally {
                    await rt.reload()
                  }
                }}
                session={snap}
                record={rt.record}
                onWithdraw={id =>
                  rt.mutate(r => {
                    if (!r.task || r.activeDispatch?.id !== id) return r
                    const task = transition(
                      r.task,
                      { type: 'dispatchRejected', stageId: r.activeDispatch.stageId },
                      Date.now(),
                    )
                    return { ...r, task, activeDispatch: null }
                  })
                }
              />
            )}
            {!lock && !!target && (
              <PlanChoices
                spec={specification(target)}
                budget={/^\d+$/.test(budget) ? Number(budget) : null}
                preference={preference}
                onPreference={setPreference}
                strategy={strategy}
                onStrategy={setStrategy}
              />
            )}
            {id && !lock && <MemoryPicker id={id} selected={memories} select={setMemories} />}
            {id && snap && rt.ready && (
              <ChannelHandoff
                onNavigate={() => setOpen(false)}
                projectId={snap.record.projectId}
                makeTask={() => build(id)}
                link={rt.record.flowRef}
                disabled={lock || props.attached || !target}
                onLink={flowRef => rt.mutate(r => ({ ...r, flowRef }))}
              />
            )}
            {id && (
              <DataControls
                sessionId={id}
                onCleared={() => {
                  flight.current?.abort()
                  setView('standard')
                  setDetails(false)
                  run(() => rt.reload())
                }}
              />
            )}
            {task && (
              <>
                <PlanEditor task={task} onCommand={c => void changed(c)} />
                <ol className="space-y-1">
                  {task.stages.map(s => (
                    <li key={s.id} className="flex justify-between gap-2 text-meta">
                      <span className="min-w-0 break-words">
                        {s.title}
                        {s.dependsOn.length > 0 && (
                          <small className="ml-1 text-fg-muted">
                            {s.id} ← {s.dependsOn.join(', ')}
                          </small>
                        )}
                      </span>
                      <span className="shrink-0 text-fg-muted">
                        {s === activeStage && s.state === 'running' && (!s.turnId || snap?.turnId !== s.turnId)
                          ? tr('aosk.receiptPending')
                          : tr(`aosk.${s.state}`)}
                      </span>
                    </li>
                  ))}
                </ol>
                <details className="text-meta">
                  <summary>{tr('aosk.history')}</summary>
                  {task.plans.map(p => (
                    <section key={p.revision} className="py-1">
                      <strong>v{p.revision}</strong>
                      <p>{p.stages.map(s => s.title).join(' → ')}</p>
                    </section>
                  ))}
                  {task.events.slice(-limit).map(e => (
                    <div key={e.seq}>
                      <time>{new Date(e.at).toLocaleTimeString()}</time> · {e.type} {e.stageId}
                    </div>
                  ))}
                </details>
                <div className="flex flex-wrap">
                  {act('checkpoint', undefined, !lock)}
                  {act('review', undefined, !!busy)}
                  {act('cancel', undefined, !lock)}
                  {state === 'failed' && (
                    <button type="button" className={button} onClick={() => void changed({ type: 'retry' })}>
                      {tr('aosk.retry')}
                    </button>
                  )}
                  {task.checkpoints.map(cp => (
                    <button
                      type="button"
                      className={button}
                      key={cp.id}
                      onClick={() => void changed({ type: 'restore', checkpointId: cp.id })}
                    >
                      {tr('aosk.restore')} {cp.id}
                    </button>
                  ))}
                </div>
              </>
            )}
            {reviewStage && (
              <fieldset className="rounded border border-line-card p-2 text-meta">
                <legend>{tr('aosk.verify')}</legend>
                <p>{reviewStage.acceptance.join(' · ')}</p>
                {reviewStage.evidence.map(item => (
                  <div key={item} className="flex gap-1">
                    <input
                      type="checkbox"
                      aria-label={item}
                      checked={selected.includes(item)}
                      onChange={e => setSelected(v => (e.target.checked ? [...v, item] : v.filter(k => k !== item)))}
                    />
                    {link(item)}
                  </div>
                ))}
                <button
                  type="button"
                  className={button}
                  disabled={!selected.length}
                  onClick={() => void changed({ type: 'verify', stageId: reviewStage.id, evidence: selected })}
                >
                  {tr('aosk.confirm')}
                </button>
              </fieldset>
            )}
            <label className="block text-meta">
              {tr('aosk.view')}
              <select value={view} className={field} onChange={e => setView(e.target.value as View)}>
                {views.map(v => (
                  <option key={v} value={v}>
                    {tr(`aosk.${v}`)}
                  </option>
                ))}
              </select>
            </label>
            {snap?.usage && (
              <p className="rounded-md bg-subtle px-2.5 py-2 text-meta text-fg-secondary">
                {tr('aosk.usage')} · {(
                  snap.usage.inputTokens + snap.usage.outputTokens + snap.usage.cacheReadTokens + snap.usage.cacheWriteTokens
                ).toLocaleString()} · {tr('aosk.cost')} · {snap.usage.costUsd ?? tr('aosk.unavailable')}
              </p>
            )}
            {view === 'full' && (
              <ul>
                {trace.slice(-limit).map((t, i) => (
                  <li className="break-words text-meta" key={i}>
                    {new Date(t.at).toLocaleTimeString()} {t.type} {t.detail}
                  </li>
                ))}
              </ul>
            )}
            {(view === 'standard' || view === 'full' || view === 'monitor') && rows.length > 0 && (
              <details>
                <summary className="cursor-pointer py-1 text-meta text-fg-secondary">{tr('aosk.details.receipts')}</summary>
                {rows.filter(e => view !== 'monitor' || e.kind !== 'public').slice(0, limit).map(e => (
                  <div key={e.id} className="border-b border-line-subtle py-1 text-meta last:border-0">
                    {link(e.id)}
                  </div>
                ))}
              </details>
            )}
            {showReports.map(r => (
              <div key={r.id} className="border-t border-line-subtle pt-1 text-meta">
                <strong>
                  {r.purpose === 'change-review' ? tr('aosk.changeReview') : tr(`aoskRoute.${r.role}`)} · {aoskModelLabel(r)}
                </strong>
                {r.identityReviewRequired && <p className="text-warn">{tr('aoskRoute.verifyIdentity')}</p>}
                {r.entries
                  .filter(e => !e.receipt && (e.origin === 'model' || !!e.finding || !!e.write)
                    && (view !== 'minimal' || ['risk', 'failure', 'decision', 'verified'].includes(e.kind)))
                  .map((e, i) => (
                    <div key={i}>
                      <p>
                        {e.assessment?.title ?? tr(`aosk.entry.${e.kind}`)} · {e.text}
                      </p>
                      {e.evidenceIds.map(link)}
                      {e.finding && (
                        <details>
                          <summary>
                            {e.finding.category} · {e.finding.severity} · {Math.round(e.confidence * 100)}%
                          </summary>
                          <p>{e.finding.impact}</p>
                          <p>{e.finding.recommendation}</p>
                          <p>
                            {r.stageId} {r.engine} {e.finding.needsUser && tr('aosk.decisionNeeded')}
                          </p>
                        </details>
                      )}
                    </div>
                  ))}
                {r.correction?.paused && (
                  <button
                    type="button"
                    disabled={r.correction.dismissed}
                    className={button}
                    onClick={() =>
                      run(() =>
                        rt.mutate(data => ({
                          ...data,
                          reports: data.reports.map(row =>
                            row.id === r.id && row.correction
                              ? { ...row, correction: { ...row.correction, dismissed: true } }
                              : row,
                          ),
                        })),
                      )
                    }
                  >
                    {tr(r.correction.dismissed ? 'aosk.dismissed' : 'aosk.dismiss')}
                  </button>
                )}
              </div>
            ))}
            {showReports.some(r => r.entries.some(e => e.kind === 'risk')) && (
              <button type="button" className={button} disabled={!!busy} onClick={() => run(() => assess('judge'))}>
                {tr('aosk.judge')}
              </button>
            )}
            {more && (
              <button type="button" className={button} onClick={() => setLimit(v => v + 20)}>
                {tr('aosk.next')}
              </button>
            )}
          </div>
        )}
        </div>
      </Popover>
    </>
  )
}
