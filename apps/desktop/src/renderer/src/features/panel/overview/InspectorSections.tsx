import { useState, useMemo, useRef, useEffect } from 'react'
import { Bot, CircleGauge, Cpu, Goal, History, Radio, Shield, Workflow, Brain, ArchiveRestore } from 'lucide-react'
import { ENGINES, type AgentRun, type CheckpointList, type Item } from '@pixelsky/protocol'
import { bridge, PERMISSION_INFO, useEngineState } from '@/features/engine'
import { useI18n } from '@/i18n/I18nProvider'
import { tr, translateMessage, type TranslationKey } from '@/i18n/core'
import { effortLabel } from '@/features/engine/labels'
import { agnesIssueText } from '@/features/settings/agnesStatus'
import { useSettings } from '@/features/settings/SettingsProvider'
import { replyStatParts } from '@/features/session/turnStatsData'
import { contextNumber } from '@/features/session/contextData'
import { formatDuration, phaseViews, RUN_STATE_LABEL } from '@/features/session/live/agentTrace'
import { locateApproval } from '@/features/session/live/approvals/focus'
import { navigateToItem } from '@/features/search/navigation'
import { displayChangePath } from '@/features/coding/ai/turnChangesModel'
import { useChangeWorkspace } from '@/features/session/useChangeWorkspace'
import { isTimelineItem, timelineEntries, type TimelineEntry } from './timeline'
import { NOTE, Pill, Section, SectionLink } from './Section'
import { inspectorAgentState, inspectorQueue, type AgentDisplay } from './inspectorModel'
import type { SectionProps } from './OverviewPanel'

const EMPTY_ITEMS: Item[] = []
const unavailable = () => tr('overview.ctxUnreported')
const unconfirmed = () => tr('overview.inspectorUnconfirmed')

function Row({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="grid min-h-6 grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] items-start gap-2 py-0.5">
      <dt className="text-fg-muted">{label}</dt>
      <dd className="text-right break-words text-fg tabular-nums" title={String(value)}>
        {value}
      </dd>
    </div>
  )
}

// Reuse current immutable snapshot fields. Streaming item_delta does not change these references.
export function InspectorGoal({ sessionId, active }: SectionProps) {
  useI18n()
  const goal = useEngineState(s => (active ? (s.snapshots[sessionId]?.goal ?? null) : null))
  const engine = useEngineState(s => (active ? s.snapshots[sessionId]?.record.engine : undefined))
  if (!goal) return null
  const status = tr(('goal.status.' + goal.status) as TranslationKey)
  return (
    <Section id="goal" icon={Goal} title={tr('overview.inspectorGoal')} summary={status} right={status}>
      <p className="mb-1 max-h-40 overflow-y-auto whitespace-pre-wrap break-words text-fg-secondary">
        {goal.objective}
      </p>
      <dl>
        <Row
          label={tr('overview.inspectorTok')}
          value={
            goal.tokenBudget == null
              ? contextNumber(goal.tokensUsed)
              : contextNumber(goal.tokensUsed) + ' / ' + contextNumber(goal.tokenBudget)
          }
        />
      </dl>
      {goal.lastCheck && <p className={NOTE}>{goal.lastCheck.reason}</p>}
      {engine === 'codex' && (goal.status === 'active' || goal.status === 'paused') && (
        <GoalControl sessionId={sessionId} pause={goal.status === 'active'} />
      )}
    </Section>
  )
}

function GoalControl({ sessionId, pause }: { sessionId: string; pause: boolean }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return (
    <div className="mt-1">
      <Pill
        disabled={busy || !bridge}
        onClick={() => {
          if (!bridge || busy) return
          setBusy(true)
          setError('')
          void bridge
            .goal(sessionId, { kind: pause ? 'pause' : 'resume' })
            .catch((error: Error) => setError(error.message))
            .finally(() => setBusy(false))
        }}
      >
        {tr(pause ? 'overview.inspectorGoalPause' : 'overview.inspectorGoalResume')}
      </Pill>
      {error && (
        <p role="alert" className={NOTE}>
          {translateMessage(error)}
        </p>
      )}
    </div>
  )
}

export function InspectorRouting({ sessionId, active }: SectionProps) {
  useI18n()
  const record = useEngineState(s => (active ? s.snapshots[sessionId]?.record : undefined))
  const execution = useEngineState(s => (active ? s.snapshots[sessionId]?.execution : null))
  const context = useEngineState(s => (active ? s.snapshots[sessionId]?.context : null))
  const fast = useEngineState(s => (active ? s.snapshots[sessionId]?.flags?.fastState : null))
  const agnes = useEngineState(s => (active ? s.snapshots[sessionId]?.flags?.agnes : undefined))
  const mode = useEngineState(s =>
    active && record?.engine === 'codex' ? s.config?.codex?.subagentAdvisor?.dispatchMode : undefined,
  )
  if (!record) return null
  const reported = context?.source === 'diagnostic' && !context.stale && !context.diagnosticStale ? context.model : null
  return (
    <Section
      id="routing"
      icon={Cpu}
      title={tr('overview.inspectorRouting')}
      summary={reported ?? execution?.model ?? record.model ?? unconfirmed()}
      tone={agnes?.issue ? 'warn' : undefined}
    >
      <dl>
        <Row label={tr('overview.inspectorSelected')} value={record.model ?? unavailable()} />
        <Row label={tr('overview.inspectorExecutionModel')} value={execution?.model ?? unconfirmed()} />
        <Row label={tr('overview.inspectorReported')} value={reported ?? unconfirmed()} />
        <Row label={tr('overview.inspectorServerModel')} value={unconfirmed()} />
        <Row
          label={tr('overview.inspectorConfiguredEffort')}
          value={execution?.effort ? effortLabel(execution.effort) : unconfirmed()}
        />
        <Row label={tr('overview.inspectorChannel')} value={ENGINES[execution?.engine ?? record.engine].name} />
        <Row label="Fast" value={fast ? tr(('overview.inspectorFast.' + fast) as TranslationKey) : unavailable()} />
        {mode && (
          <Row
            label={tr('overview.inspectorDispatchMode')}
            value={tr(('overview.inspectorMode.' + mode) as TranslationKey)}
          />
        )}
        {context?.window && <Row label={tr('overview.ctxBackground')} value={contextNumber(context.window)} />}
      </dl>
      <p className={NOTE}>{tr('overview.routingEvidence')}</p>
      {(context?.stale || context?.saved) && <p className={NOTE}>{tr('overview.contextStale')}</p>}
      {agnes?.issue && <p className={NOTE}>{agnesIssueText(agnes.issue)}</p>}
      <InspectorReroutes sessionId={sessionId} />
    </Section>
  )
}

const agentStatus = (s: AgentDisplay) =>
  s === 'unknown' ? unavailable() : s === 'waiting' ? tr('overview.stateWaiting') : RUN_STATE_LABEL[s]

function AgentRow({ run }: { run: AgentRun }) {
  const state = inspectorAgentState(run.state)
  return (
    <details className="border-b border-line-subtle py-1 last:border-b-0">
      <summary className="cursor-pointer py-0.5">
        <span className="ml-1 break-words text-fg">{run.label || run.id}</span>
        <span className="ml-2 text-label text-fg-muted">{agentStatus(state)}</span>
      </summary>
      <dl className="pl-2">
        <Row label={tr('overview.inspectorReported')} value={run.model || unconfirmed()} />
        <Row
          label={tr('overview.inspectorEffort')}
          value={
            run.effort === null
              ? tr('overview.inspectorNoReasoning')
              : run.effort === 'minimal'
                ? run.effort
                : run.effort
                  ? effortLabel(run.effort)
                  : unavailable()
          }
        />
        {run.modelSource && (
          <Row
            label={tr('overview.inspectorSource')}
            value={tr(('overview.inspectorSource.' + run.modelSource) as TranslationKey)}
          />
        )}
        {run.durationMs > 0 && <Row label={tr('overview.inspectorElapsed')} value={formatDuration(run.durationMs)} />}
        <Row label={tr('overview.inspectorTok')} value={run.tokens > 0 ? contextNumber(run.tokens) : unavailable()} />
        {run.id && <Row label="Agent ID" value={run.id} />}
      </dl>
      {(run.prompt || run.result) && (
        <p className="mt-1 max-h-28 overflow-y-auto whitespace-pre-wrap break-words pl-2 text-meta text-fg-muted">
          {run.result || run.prompt}
        </p>
      )}
    </details>
  )
}

export function InspectorAgents({ sessionId, active }: SectionProps) {
  useI18n()
  const runs = useEngineState(s => (active ? s.snapshots[sessionId]?.runs : undefined))
  const state = useEngineState(s => (active ? s.snapshots[sessionId]?.state : undefined))
  const agents = useMemo(() => {
    const seen = new Set<string>()
    return (runs?.agents ?? []).concat(runs?.workflows.flatMap(flow => flow.agents) ?? []).filter(agent => {
      if (!agent.id) return true
      if (seen.has(agent.id)) return false
      seen.add(agent.id)
      return true
    })
  }, [runs])
  if (!agents.length && (!state || state === 'idle')) return null
  const live = agents.filter(agent => inspectorAgentState(agent.state) === 'running').length
  const waiting = agents.filter(agent => ['waiting', 'queued'].includes(inspectorAgentState(agent.state))).length
  const done = agents.filter(agent => inspectorAgentState(agent.state) === 'done').length
  const main = state === 'running' ? tr('overview.stateRunning')
    : state === 'waiting' ? tr('overview.stateWaiting') : state === 'idle' ? tr('overview.stateIdle') : unavailable()
  return (
    <Section
      id="agents"
      icon={Bot}
      title={tr('overview.inspectorAgents')}
      summary={tr('overview.agentHeadline', { main, children: agents.length })}
    >
      <dl>
        <Row
          label={tr('overview.inspectorMainAgent')}
          value={main}
        />
      </dl>
      <p className={NOTE}>{agents.length ? tr('overview.inspectorAgentsSummary', { live, waiting, done }) : tr('overview.noObservedSubagents')}</p>
      {agents
        .slice(-20)
        .reverse()
        .map((run, index) => (
          <AgentRow key={run.id || run.label + ':' + index} run={run} />
        ))}
    </Section>
  )
}

export function InspectorTransport({ sessionId, active }: SectionProps) {
  useI18n()
  const queue = useEngineState(s => (active ? s.snapshots[sessionId]?.queue : undefined))
  const paused = useEngineState(s => (active ? s.snapshots[sessionId]?.queuePaused : undefined))
  const retry = useEngineState(s => (active ? s.snapshots[sessionId]?.retry : undefined))
  if (!queue || (!queue.length && !retry && !paused)) return null
  const summary = inspectorQueue(queue)
  const issue = summary.failed + summary.uncertain
  const lastError = [...queue].reverse().find(q => q.error)
  const reconnect = queue.find(q => q.reconnect)?.reconnect
  return (
    <Section
      id="transport"
      icon={Radio}
      title={tr('overview.inspectorTransport')}
      summary={
        issue
          ? tr('overview.inspectorAlerts', { count: issue })
          : tr('overview.inspectorQueued', { count: summary.queued })
      }
      tone={issue ? 'warn' : undefined}
    >
      <dl>
        <Row label={tr('overview.inspectorQueuedLabel')} value={summary.queued} />
        <Row label={tr('overview.inspectorSending')} value={summary.sending} />
        <Row label={tr('overview.inspectorAcknowledged')} value={summary.acknowledged} />
        <Row label={tr('overview.inspectorUnconfirmed')} value={summary.uncertain} />
        <Row label={tr('overview.inspectorFailed')} value={summary.failed} />
        {reconnect && (
          <Row label={tr('overview.inspectorReconnect')} value={reconnect.attempt + ' / ' + reconnect.max} />
        )}
        {paused && <Row label={tr('overview.inspectorQueuedLabel')} value={tr('goal.status.paused')} />}
      </dl>
      {(lastError?.error || retry?.reason) && (
        <p className={NOTE}>{translateMessage(lastError?.error ?? retry?.reason ?? '')}</p>
      )}
      <p className={NOTE}>{tr('overview.inspectorAckNote')}</p>
    </Section>
  )
}

export function InspectorHooks({ sessionId, active }: SectionProps) {
  useI18n()
  const settings = useSettings()
  const record = useEngineState(s => (active ? s.snapshots[sessionId]?.record : undefined))
  const pending = useEngineState(s => (active ? s.snapshots[sessionId]?.pending : undefined))
  const agnes = useEngineState(s => (active ? s.snapshots[sessionId]?.flags?.agnes : undefined))
  if (!record) return null
  const approvalCount = pending?.length ?? 0
  const summary = approvalCount
    ? tr('overview.inspectorApprovalCount', { count: approvalCount })
    : agnes?.issue
      ? tr('agnesStatus.hookChip')
      : agnes
        ? tr('agnesStatus.lastOk')
        : unavailable()
  return (
    <Section
      id="hooks"
      icon={Shield}
      title={tr('overview.inspectorHooks')}
      summary={summary}
      tone={approvalCount || agnes?.issue ? 'warn' : undefined}
    >
      <dl>
        <Row label={tr('overview.inspectorPermission')} value={PERMISSION_INFO[record.permissionMode].label} />
        <Row
          label={tr('overview.inspectorHookStatus')}
          value={agnes?.issue ? agnesIssueText(agnes.issue) : agnes ? tr('agnesStatus.lastOk') : unavailable()}
        />
        {agnes && <Row label={tr('overview.inspectorChecked')} value={new Date(agnes.at).toLocaleTimeString()} />}
      </dl>
      {pending?.map(req => (
        <SectionLink key={req.requestId} onClick={() => locateApproval(sessionId, req.requestId)}>
          {req.title}
        </SectionLink>
      ))}
      {agnes?.issue && (
        <SectionLink onClick={() => settings.openSettings('subagents')}>{tr('overview.attentionLocate')}</SectionLink>
      )}
    </Section>
  )
}

export function InspectorWorkflow({ sessionId, active }: SectionProps) {
  useI18n()
  const runs = useEngineState(s => (active ? s.snapshots[sessionId]?.runs.workflows : undefined))
  const workflow = runs?.at(-1)
  if (!workflow) return null
  const phases = phaseViews(workflow)
  return (
    <Section
      id="workflow"
      icon={Workflow}
      title={tr('overview.inspectorWorkflow')}
      summary={agentStatus(inspectorAgentState(workflow.status))}
    >
      <p className={NOTE}>{workflow.name}</p>
      {phases.map((phase, index) => (
        <p key={index} className="py-0.5 text-fg-muted">
          {phase.title}
        </p>
      ))}
    </Section>
  )
}

function useObservedItems(
  sessionId: string,
  active: boolean,
  predicate: (item: Item) => boolean,
  limit: number,
): readonly Item[] {
  const kept = useRef<readonly Item[]>(EMPTY_ITEMS)
  return useEngineState(s => {
    const list = active ? s.snapshots[sessionId]?.items : undefined
    if (!list) return EMPTY_ITEMS
    const result: Item[] = []
    for (let i = list.length - 1; i >= Math.max(0, list.length - 512) && result.length < limit; i--) {
      if (predicate(list[i]!)) result.push(list[i]!)
    }
    if (result.length === kept.current.length && result.every((item, i) => item === kept.current[i]))
      return kept.current
    return (kept.current = result)
  })
}

export function InspectorMemory({ sessionId, active }: SectionProps) {
  useI18n()
  const items = useObservedItems(
    sessionId,
    active,
    item => item.kind === 'assistant' && !!item.memoryCitations?.length,
    20,
  )
  const citations = useMemo(
    () => items.flatMap(item => (item.kind === 'assistant' ? (item.memoryCitations ?? []) : [])),
    [items],
  )
  if (!citations.length) return null
  return (
    <Section
      id="memory"
      icon={Brain}
      title={tr('overview.inspectorMemory')}
      summary={tr('overview.inspectorMemoryCount', { count: citations.length })}
    >
      <p className={NOTE}>{tr('overview.inspectorMemoryScope')}</p>
      {citations.slice(0, 40).map((entry, index) => (
        <p key={index} className="truncate py-0.5 text-fg-muted" title={entry.path}>
          {entry.path.split(/[\\/]/).at(-1)}:{entry.lineStart}–{entry.lineEnd}
        </p>
      ))}
    </Section>
  )
}

export function InspectorProcesses({ sessionId, active }: SectionProps) {
  useI18n()
  const tasks = useEngineState(s => (active ? s.snapshots[sessionId]?.tasks : undefined))
  if (!tasks?.length) return null
  return (
    <Section
      id="processes"
      icon={CircleGauge}
      title={tr('overview.inspectorProcesses')}
      summary={tr('overview.inspectorRunningCount', { count: tasks.length })}
    >
      <ul className="space-y-1">
        {tasks.slice(0, 20).map(task => (
          <li key={task.id} className="text-fg-secondary">
            {task.description || task.kind}
            {task.message && <p className="break-words text-meta text-fg-muted">{task.message}</p>}
          </li>
        ))}
      </ul>
    </Section>
  )
}

export function InspectorTimeline({ sessionId, active }: SectionProps) {
  useI18n()
  const items = useObservedItems(sessionId, active, isTimelineItem, 512)
  const entries = useMemo(() => timelineEntries(items), [items])
  const root = useChangeWorkspace({ sessionId })
  if (!entries.length) return null
  return (
    <Section
      id="timeline"
      icon={History}
      title={tr('overview.inspectorTimeline')}
      summary={tr('overview.inspectorRecentCount', { count: entries.length })}
    >
      <ol className="divide-y divide-line-subtle">
        {entries.map(entry => <TimelineRow key={entry.item.id} entry={entry} sessionId={sessionId} root={root} />)}
      </ol>
    </Section>
  )
}

function TimelineRow({ entry, sessionId, root }: { entry: TimelineEntry; sessionId: string; root: string }) {
  const { item } = entry
  const title = tr(`overview.inspectorEvent.${item.kind}`)
  const status = item.kind === 'turn_stats' ? item.outcome : 'status' in item ? item.status : null
  const result = status ? tr(`overview.timelineStatus.${status}`) : null
  const failure = status === 'failed' || status === 'declined' || (item.kind === 'notice' && item.level === 'error')
  const agent = 'subagent' in item ? item.subagent : null
  const text =
    item.kind === 'user' || item.kind === 'notice' ? item.text :
    item.kind === 'command' ? item.command : item.kind === 'tool' ? [item.name, item.title].filter(Boolean).join(' · ') :
    item.kind === 'todo' ? (item.steps.find(step => step.status === 'in_progress') ?? item.steps.find(step => step.status === 'pending'))?.text : null
  const stats =
    item.kind === 'turn_stats'
      ? replyStatParts(item.usage).parts.filter(part => part.key === 'elapsed' || part.key === 'tokens').map(part => part.text).join(' · ') ||
        (item.usage.durationMs > 0 ? formatDuration(item.usage.durationMs) : '')
      : item.kind === 'command' && item.exitCode !== null ? tr('overview.timelineExit', { code: item.exitCode }) :
        item.kind === 'todo' && item.steps.length ? tr('overview.timelineSteps', { done: item.steps.filter(step => step.status === 'completed').length, total: item.steps.length }) : ''
  const timestamp = item.kind === 'user' && item.createdAt > 0 ? new Date(item.createdAt) : null
  const select = (id: string) => navigateToItem(sessionId, id)
  const files = 'files' in entry ? [...entry.files.values()] : []
  const fileLabels = files.slice(0, 3).map(({ file }) => displayChangePath(root, file.path))
  return (
    <li className="min-w-0 py-1.5 first:pt-0">
      <button type="button" title={tr('overview.timelineJump')} onClick={() => select(item.id)}
        className="press flex min-w-0 w-full flex-wrap items-baseline gap-x-2 rounded px-1 py-0.5 text-left hover:bg-hover">
        <span className="font-medium text-fg">{files.length ? tr('overview.timelineFiles', { count: files.length }) : title}</span>
        <span className={failure ? 'text-warn-fg' : 'text-fg-muted'}>
          {[result, agent, stats].filter(Boolean).join(' · ')}
        </span>
        {timestamp && <time className="ml-auto text-label text-fg-muted" dateTime={timestamp.toISOString()}>
          {timestamp.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
        </time>}
        {text && <span className="line-clamp-2 w-full break-words text-fg-secondary">{text}</span>}
      </button>
      {!!files.length && (
        <details className="px-1">
          <summary className="cursor-pointer truncate text-meta text-fg-secondary">
            {fileLabels.join(tr('overview.fileListSeparator'))}{files.length > 3 ? ' …' : ''}
          </summary>
          <ul className="max-h-48 overflow-y-auto pl-3">
            {files.map(({ file, itemId }) => (
              <li key={file.path}>
                <button type="button" title={displayChangePath(root, file.path)} onClick={() => select(itemId)}
                  className="press grid w-full grid-cols-[minmax(0,1fr)_auto] gap-2 rounded px-1 py-0.5 text-left text-meta hover:bg-hover">
                  <span className="truncate">{displayChangePath(root, file.path)}</span>
                  {file.diff && <span className="tabular-nums"><span className="text-success">+{file.added}</span>{' '}<span className="text-danger">−{file.removed}</span></span>}
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </li>
  )
}

function InspectorReroutes({ sessionId }: { sessionId: string }) {
  const items = useObservedItems(sessionId, true, item => item.kind === 'notice' && !!item.modelReroute, 12)
  if (!items.length) return null
  return (
    <div className="mt-1 border-t border-line-subtle pt-1">
      <p className={NOTE}>{tr('overview.inspectorReroute')}</p>
      {items.map(item =>
        item.kind === 'notice' && item.modelReroute ? (
          <dl key={item.id} title={item.modelReroute.turnId}>
            <Row
              label={new Date(item.modelReroute.at).toLocaleTimeString()}
              value={(item.modelReroute.from || unconfirmed()) + ' → ' + item.modelReroute.to}
            />
          </dl>
        ) : null,
      )}
    </div>
  )
}

export function InspectorPerformance({ sessionId, active }: SectionProps) {
  useI18n()
  const [last] = useObservedItems(sessionId, active, item => item.kind === 'turn_stats', 1)
  if (!last || last.kind !== 'turn_stats') return null
  const parts = replyStatParts(last.usage).parts.filter(part =>
    ['elapsed', 'firstToken', 'speed', 'cacheHitRate'].includes(part.key),
  )
  if (!parts.length) return null
  return (
    <Section id="performance" icon={CircleGauge} title={tr('overview.inspectorPerformance')} summary={parts[0]?.text}>
      <dl>
        {parts.map(part => (
          <Row key={part.key} label={part.title} value={part.text} />
        ))}
      </dl>
    </Section>
  )
}

export function InspectorCheckpoints({ sessionId, active }: SectionProps) {
  useI18n()
  const record = useEngineState(s => (active ? s.snapshots[sessionId]?.record : undefined))
  if (!record?.cwd || !bridge) return null
  return (
    <Section id="checkpoints" icon={ArchiveRestore} title={tr('overview.inspectorCheckpoints')}>
      <CheckpointRead sessionId={sessionId} />
    </Section>
  )
}

function CheckpointRead({ sessionId }: { sessionId: string }) {
  const [list, setList] = useState<CheckpointList | null>(null)
  const [error, setError] = useState('')
  const done = useEngineState(s => s.snapshots[sessionId]?.state === 'idle')
  useEffect(() => {
    let live = true
    void bridge?.checkpoints(sessionId).then(
      result => {
        if (live) {
          setList(result)
          setError('')
        }
      },
      (reason: Error) => {
        if (live) setError(reason.message)
      },
    )
    return () => {
      live = false
    }
  }, [sessionId, done])
  if (error)
    return (
      <p className={NOTE} role="status">
        {translateMessage(error)}
      </p>
    )
  if (!list) return <p className={NOTE}>{tr('overview.inspectorLoading')}</p>
  const found = list.turns
    .filter(row => row.files !== null)
    .slice(-5)
    .reverse()
  return (
    <>
      {list.disabled && (
        <p className={NOTE}>
          {list.message ? translateMessage(list.message) : tr('overview.inspectorCheckpointUnavailable')}
        </p>
      )}
      {found.length ? (
        <dl>
          {found.map(row => (
            <Row
              key={row.itemId}
              label={new Date(row.at).toLocaleString()}
              value={tr('overview.inspectorCheckpointFiles', { count: row.files!.length })}
            />
          ))}
        </dl>
      ) : (
        <p className={NOTE}>{tr('overview.inspectorCheckpointEmpty')}</p>
      )}
    </>
  )
}
