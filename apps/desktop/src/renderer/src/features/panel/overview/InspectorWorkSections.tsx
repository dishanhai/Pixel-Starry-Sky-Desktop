import { useState } from 'react'
import { Activity, GitBranch, ListOrdered } from 'lucide-react'
import type { QueuedMessage } from '@pixelsky/protocol'
import { bridge, useEngineState } from '@/features/engine'
import { useSessionStatus } from '@/features/sidebar/useSessionStatus'
import { visiblePrs } from '@/features/sidebar/sessionStatusModel'
import { useWorkspaceSample } from '@/features/logs/workspaceSample'
import { useI18n } from '@/i18n/I18nProvider'
import { tr, translateMessage, type TranslationKey } from '@/i18n/core'
import { useGitStatus } from '../git/summary'
import { openRightTab } from '../workspaceStore'
import type { SectionProps } from './OverviewPanel'
import { NOTE, Pill, Section, SectionLink } from './Section'

function Field({ name, value }: { name: string; value: string | number }) {
  return (
    <div className="grid min-h-6 grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-2 py-0.5">
      <dt className="text-fg-muted">{name}</dt>
      <dd title={String(value)} className="text-right break-words text-fg tabular-nums">
        {value}
      </dd>
    </div>
  )
}

const missing = () => tr('overview.ctxUnreported')
const miB = (value: number | null) => (value === null ? missing() : value + ' MiB')
const cpu = (value: number | null) => (value === null ? missing() : value.toFixed(1) + '%')

export function InspectorTelemetry({ active }: SectionProps) {
  if (!active) return null
  return <TelemetryCard />
}

function TelemetryCard() {
  useI18n()
  const sample = useWorkspaceSample()
  if (!sample) return null
  return (
    <Section
      id="telemetry"
      icon={Activity}
      title={tr('overview.workTelemetry')}
      summary={tr('overview.workTelemetrySummary', { memory: miB(sample.browserRssMb) })}
    >
      <p className={NOTE}>{tr('overview.workTelemetryLocal', { time: new Date(sample.at).toLocaleTimeString() })}</p>
      <dl>
        <Field name={tr('overview.workMainCpu')} value={cpu(sample.browserCpu)} />
        <Field name={tr('overview.workRendererCpu')} value={cpu(sample.rendererCpu)} />
        <Field name={tr('overview.workMainRss')} value={miB(sample.browserRssMb)} />
        <Field name={tr('overview.workRendererRss')} value={miB(sample.rendererWorkingSetMb)} />
        <Field
          name={tr('overview.workHostMem')}
          value={miB(sample.systemAvailableMb) + ' / ' + miB(sample.systemTotalMb)}
        />
        <Field name={tr('overview.workEngineProc')} value={sample.localEngineProcesses ?? missing()} />
        <Field name={tr('overview.workRunningEngines')} value={sample.localRunningEngines ?? missing()} />
        <Field name={tr('overview.workTerminalViews')} value={sample.mountedTerminalViews ?? missing()} />
      </dl>
    </Section>
  )
}

const QUEUE_KEYS: Record<QueuedMessage['status'], TranslationKey> = {
  queued: 'overview.inspectorQueuedLabel',
  dispatching: 'overview.inspectorSending',
  delivering: 'overview.inspectorSending',
  running: 'overview.stateRunning',
  failed: 'overview.inspectorFailed',
  uncertain: 'overview.inspectorUnconfirmed',
}

export function InspectorQueueSection({ active, sessionId }: SectionProps) {
  useI18n()
  const queue = useEngineState(s => (active ? s.snapshots[sessionId]?.queue : undefined))
  const paused = useEngineState(s => (active ? s.snapshots[sessionId]?.queuePaused : false))
  if (!queue || (!queue.length && !paused)) return null
  const queued = queue.filter(item => item.status === 'queued').length
  return (
    <Section
      id="queue"
      icon={ListOrdered}
      title={tr('overview.workQueue')}
      summary={paused ? tr('goal.status.paused') : tr('overview.inspectorQueued', { count: queued })}
    >
      <QueueRows sessionId={sessionId} queue={queue} paused={Boolean(paused)} />
    </Section>
  )
}

function QueueRows({
  sessionId,
  queue,
  paused,
}: {
  sessionId: string
  queue: readonly QueuedMessage[]
  paused: boolean
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return (
    <>
      <ol className="max-h-60 overflow-y-auto">
        {queue.slice(0, 20).map(item => (
          <li key={item.id} className="border-b border-line-subtle py-1 last:border-b-0">
            <div className="flex justify-between gap-2 text-meta text-fg-muted">
              <span>{tr(QUEUE_KEYS[item.status])}</span>
              <time dateTime={new Date(item.createdAt).toISOString()}>
                {new Date(item.createdAt).toLocaleTimeString()}
              </time>
            </div>
            {item.text && <p className="line-clamp-2 break-words">{item.text}</p>}
            {item.error && <p className="break-words text-warn-fg">{translateMessage(item.error)}</p>}
          </li>
        ))}
      </ol>
      {queue.length > 20 && <p className={NOTE}>{tr('overview.workQueueFirst', { count: 20 })}</p>}
      {paused && (
        <Pill
          disabled={busy || !bridge}
          onClick={() => {
            if (busy || !bridge) return
            setError('')
            setBusy(true)
            void bridge
              .resumeQueue(sessionId)
              .catch((error: Error) => setError(error.message))
              .finally(() => setBusy(false))
          }}
        >
          {tr('overview.workResumeQueue')}
        </Pill>
      )}
      {error && (
        <p role="alert" className={NOTE}>
          {translateMessage(error)}
        </p>
      )}
    </>
  )
}

export function InspectorGit({ sessionId, active }: SectionProps) {
  useI18n()
  const git = useGitStatus(active ? { sessionId } : null)
  if (!git?.repo) return null
  return (
    <Section
      id="git"
      icon={GitBranch}
      title={tr('overview.workGit')}
      summary={git.branch ?? git.head?.slice(0, 8) ?? missing()}
      tone={git.conflicted.length ? 'bad' : undefined}
    >
      <dl>
        <Field name={tr('overview.workGitBranch')} value={git.branch ?? missing()} />
        <Field name="Commit" value={git.head ?? missing()} />
        <Field name={tr('overview.workGitUpstream')} value={git.upstream ?? missing()} />
        {git.upstream && <Field name={tr('overview.workGitSync')} value={'↑ ' + git.ahead + ' · ↓ ' + git.behind} />}
        <Field name={tr('overview.workGitStaged')} value={git.staged.length} />
        <Field name={tr('overview.workGitUnstaged')} value={git.unstaged.length} />
        <Field name={tr('overview.workGitUntracked')} value={git.untracked.length} />
        <Field name={tr('overview.workGitConflicts')} value={git.conflicted.length} />
      </dl>
      <CiEvidence sessionId={sessionId} />
      <SectionLink onClick={() => openRightTab('git')}>{tr('overview.gitPanel')}</SectionLink>
    </Section>
  )
}

function CiEvidence({ sessionId }: { sessionId: string }) {
  const { prs } = useSessionStatus()
  const linked = visiblePrs(prs[sessionId])
  if (!linked.length) return null
  return (
    <details className="my-1 border-t border-line-subtle pt-1">
      <summary className="cursor-pointer py-1 text-fg-muted">
        {tr('overview.workLinkedCi', { count: linked.length })}
      </summary>
      <dl>
        {linked.map(pr => {
          const checks = pr.checks ?? []
          const pass = checks.filter(check => check.state === 'pass').length
          const fail = checks.filter(check => check.state === 'fail').length
          const pending = checks.length - pass - fail
          return (
            <Field
              key={pr.url}
              name={pr.title || '#' + pr.number}
              value={checks.length ? tr('overview.workCiCounts', { pass, fail, pending }) : missing()}
            />
          )
        })}
      </dl>
    </details>
  )
}
