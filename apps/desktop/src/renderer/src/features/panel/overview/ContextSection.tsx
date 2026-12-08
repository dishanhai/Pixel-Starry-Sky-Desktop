// 当前会话的上下文预算，使用已有请求事件与引擎诊断。
import { useState, type ReactNode } from 'react'
import { Gauge } from 'lucide-react'
import type { ContextDetail, ContextWindow } from '@pixelsky/protocol'
import { cn } from '@/ui'
import { isDemo } from '@/data'
import { useI18n } from '@/i18n/I18nProvider'
import { tr, translateMessage } from '@/i18n/core'
import { bridge, useEngineState } from '@/features/engine'
import {
  compactBlock,
  contextLabel,
  contextNumber,
  contextPercentage,
  contextSegments,
} from '@/features/session/contextData'
import { requestContextDetails } from '@/features/session/contextFocus'
import { agoText } from '@/features/session/live/agentActivity'
import { percentText, type QuotaLevel } from '@/features/session/quota/quotaModel'
import { useMinuteNow } from '@/features/session/quota/quotaStore'
import { contextLevel, contextSplit, type ContextSplit } from './overviewModel'
import { useHasComposer, useSessionContext } from './overviewData'
import type { SectionProps } from './OverviewPanel'
import { NOTE, Pill, SECTION_LINKS, SectionLink, Section, type PillTone, type Tone } from './Section'

/** 空闲少于窗口的这一比例：快自动压缩了，说明变橙 */
const SOON = 0.05

export const LEVEL_TONE: Record<QuotaLevel, Tone | undefined> = { normal: undefined, warn: 'warn', full: 'bad' }

export function ContextSection({ sessionId, active }: SectionProps) {
  useI18n()
  const context = useSessionContext(sessionId, active)
  if (!active) return null
  const percent = contextPercentage(context)
  const split = context && contextSplit(context)
  const level = percent === null ? 'normal' : contextLevel(percent)
  const summary =
    percent === null || !split
      ? tr('overview.ctxUnreported')
      : percentText(percent) + ' · ' + contextNumber(split.used) + ' / ' + contextNumber(split.window)
  return (
    <Section
      id="context"
      icon={Gauge}
      title={tr('overview.ctxBackground')}
      summary={summary}
      right={summary}
      tone={LEVEL_TONE[level]}
    >
      {context && split ? (
        <ContextBody key={sessionId} sessionId={sessionId} context={context} split={split} level={level} />
      ) : (
        <p className={NOTE}>{tr('overview.ctxUnreported')}</p>
      )}
    </Section>
  )
}

const FILL: Record<QuotaLevel, string> = { normal: 'bg-accent', warn: 'bg-warn', full: 'bg-danger' }

/** 三段条：已用（按比例变色）、空闲（灰）、自动压缩预留（斜纹，靠右） */
function ContextBar({ split, level }: { split: ContextSplit; level: QuotaLevel }) {
  const used = (split.used / split.window) * 100
  return (
    <div
      role="progressbar"
      aria-label={tr('session.ContextWindowButton.contextUsage')}
      aria-valuenow={Math.min(100, Math.round(used))}
      aria-valuemin={0}
      aria-valuemax={100}
      className="relative h-1.5 overflow-hidden rounded-full bg-ov-track"
    >
      <i
        className={cn('absolute inset-y-0 left-0 rounded-full', FILL[level])}
        style={{ width: `${Math.min(used, 100)}%` }}
      />
      {split.buffer > 0 && (
        <i
          title={tr('overview.ctxBuffer', { n: contextNumber(split.buffer) })}
          className="ov-hatch absolute inset-y-0 right-0"
          style={{ width: `${(split.buffer / split.window) * 100}%` }}
        />
      )}
    </div>
  )
}

/** 压缩要花一次模型调用，按钮先在原地确认；运行中、有排队时点不了。这里和「要处理」共用，各放各的位置 */
export function useCompactAction(sessionId: string, tone?: PillTone): { button: ReactNode; details: ReactNode } {
  const blocked = useEngineState(s => compactBlock(s.snapshots[sessionId]))
  const [confirm, setConfirm] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const canCompact = !isDemo && !blocked && !busy
  const compact = async (): Promise<void> => {
    if (!canCompact) return
    setBusy(true)
    setError('')
    try {
      await bridge?.compact(sessionId)
      setConfirm(false)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return {
    button: (
      <Pill
        tone={tone}
        disabled={!canCompact}
        title={
          isDemo
            ? tr('session.ContextWindowButton.engineActionsAreUnavailable')
            : blocked === 'busy'
              ? tr('session.ContextWindowButton.waitForCurrentTask')
              : blocked === 'unsupported'
                ? tr('session.ContextWindowButton.thisEngineDoesNot')
                : tr('session.ContextWindowButton.compactingCallsModelAnd')
        }
        onClick={() => setConfirm(v => !v)}
      >
        {tr('session.ContextWindowButton.compactConversation')}
      </Pill>
    ),
    details: (
      <>
        {confirm && (
          <div className="mt-2 rounded-xl bg-ov-chip px-2.5 py-2 text-meta leading-[1.45] text-fg-secondary">
            <p>{tr('session.ContextWindowButton.compactingCallsModelAnd2')}</p>
            <div className="flex justify-end gap-1.5 pt-1.5">
              <Pill tone="ghost" onClick={() => setConfirm(false)}>
                {tr('account.AccountMenu.cancel')}
              </Pill>
              <Pill tone="primary" disabled={!canCompact} onClick={() => void compact()}>
                {tr('session.ContextWindowButton.startCompaction')}
              </Pill>
            </div>
          </div>
        )}
        {error && (
          <p role="status" className="mt-2 text-meta text-danger">
            {translateMessage(error)}
          </p>
        )}
      </>
    ),
  }
}

function ContextBody({
  sessionId,
  context,
  split,
  level,
}: {
  sessionId: string
  context: ContextWindow
  split: ContextSplit
  level: QuotaLevel
}) {
  useI18n()
  const now = useMinuteNow()
  const hasComposer = useHasComposer(sessionId)
  const compact = useCompactAction(sessionId, level === 'full' ? 'primary' : 'default')
  const diagnostic = context.diagnostic
  const rows = diagnostic ? contextOverviewRows(context) : []
  const chartRows = rows.filter(row => row.kind === 'used')
  const chartTotal = chartRows.reduce((sum, row) => sum + row.tokens, 0)
  const soon = split.buffer > 0 && split.free < split.window * SOON
  const showBreakdown =
    !context.diagnosticStale &&
    !context.stale &&
    chartRows.length > 0 &&
    chartTotal <= split.used &&
    split.used <= split.window
  const observed = context.diagnostic?.observedAt ?? context.observedAt
  return (
    <>
      <div className="mb-1.5 flex min-w-0 items-baseline gap-1.5">
        <b className="text-section font-medium tabular-nums">{contextNumber(split.used)}</b>
        <span className="truncate text-fg-muted">
          / {[contextNumber(split.window), context.model].filter(Boolean).join(' · ')}
        </span>
        {observed !== null && (
          <span className="ml-auto shrink-0 text-label text-fg-faint">{agoText(Math.max(0, now - observed))}</span>
        )}
      </div>
      {showBreakdown ? (
        <div
          role="progressbar"
          aria-label={tr('session.ContextWindowButton.contextUsage')}
          aria-valuenow={Math.min(100, Math.round((split.used / split.window) * 100))}
          className="flex h-1.5 overflow-hidden rounded-full bg-ov-track"
        >
          {chartRows.map(row => (
            <span
              key={row.key}
              title={row.name}
              className={cn('shrink-0', row.color)}
              style={{ width: `${(row.tokens / split.window) * 100}%` }}
            />
          ))}
          <span className={FILL[level]} style={{ width: `${((split.used - chartTotal) / split.window) * 100}%` }} />
          <span className="flex-1" />
          {!!split.buffer && (
            <span className="ov-hatch shrink-0" style={{ width: `${(split.buffer / split.window) * 100}%` }} />
          )}
        </div>
      ) : (
        <ContextBar split={split} level={level} />
      )}
      {context.compacting ? (
        <p className={NOTE}>{tr('session.ContextWindowButton.compacting')}</p>
      ) : soon ? (
        <p className={cn(NOTE, 'text-warn-fg')}>{tr('overview.ctxCompactSoon', { n: contextNumber(split.free) })}</p>
      ) : null}
      <div className="mt-2 grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-2.5 gap-y-1 tabular-nums">
        {rows.map(row => (
          <div key={row.key} className="contents">
            <span title={row.name} className="flex min-w-0 items-center gap-1.5 text-fg-secondary">
              <i aria-hidden className={cn('size-2 shrink-0 rounded-[3px]', row.color)} />
              <span className="truncate">{row.name}</span>
            </span>
            <span className="text-right text-fg-muted">{contextNumber(row.tokens)}</span>
            <span className="min-w-9 text-right text-label text-fg-faint">
              {row.kind === 'deferred'
                ? '—'
                : percentText((row.tokens / (row.kind === 'used' ? diagnostic!.window : split.window)) * 100)}
            </span>
          </div>
        ))}
      </div>
      {!diagnostic && <p className={NOTE}>{tr('overview.ctxNoBreakdown')}</p>}
      {diagnostic && (
        <div className="mt-2 divide-y divide-line/50">
          <ContextDetailList title={tr('session.contextData.mcpTools')} rows={diagnostic.tools} />
          <ContextDetailList title={tr('session.contextData.memoryFiles')} rows={diagnostic.memory} />
          <ContextDetailList title={tr('session.contextData.customAgents')} rows={diagnostic.agents} />
          <ContextDetailList title={tr('overview.ctxSkills')} rows={diagnostic.skills} />
        </div>
      )}
      {context.diagnostic && (context.diagnosticStale || context.stale) && (
        <p className={NOTE}>{tr('overview.contextStale')}</p>
      )}
      <div className={SECTION_LINKS}>
        {compact.button}
        {context.diagnostic && hasComposer && (
          <SectionLink onClick={() => requestContextDetails(sessionId)}>{tr('overview.details')}</SectionLink>
        )}
      </div>
      {compact.details}
    </>
  )
}

export function contextOverviewRows(context: ContextWindow) {
  const diagnostic = context.diagnostic
  const split = contextSplit(context)
  if (!split || !diagnostic) return []
  const segments = contextSegments({ ...context, stale: false, diagnosticStale: false })
  const used = segments.filter(row => row.kind === 'used' && row.tokens > 0)
  const rows = [
    ...used,
    ...(split.buffer
      ? [
          {
            name: contextLabel('Autocompact buffer'),
            kind: 'buffer' as const,
            tokens: split.buffer,
            color: 'ov-hatch bg-ov-track',
          },
        ]
      : []),
    { name: contextLabel('Free space'), kind: 'free' as const, tokens: split.free, color: 'bg-ov-track' },
    ...diagnostic.categories
      .filter(row => row.kind === 'deferred' && row.tokens > 0)
      .map(row => ({ ...row, name: contextLabel(row.name), color: 'bg-fg-faint/35' })),
  ]
  return rows.map((row, index) => ({ ...row, key: row.kind + ':' + index + ':' + row.name }))
}

function ContextDetailList({ title, rows }: { title: string; rows: ContextDetail[] }) {
  if (!rows.length) return null
  return (
    <details className="py-1">
      <summary className="cursor-pointer px-0.5 py-1 text-fg-secondary">
        <span>{title}</span>
        <span className="float-right tabular-nums text-fg-muted">{rows.length}</span>
      </summary>
      <ul className="max-h-52 space-y-1 overflow-y-auto py-1 pl-2 text-label">
        {rows.map((row, index) => (
          <li key={row.name + ':' + index} className="flex items-baseline gap-2">
            <span
              title={row.source ? row.name + ' · ' + row.source : row.name}
              className="min-w-0 flex-1 truncate text-fg-muted"
            >
              {row.name}
            </span>
            <span className="shrink-0 tabular-nums text-fg-faint">{contextNumber(row.tokens)}</span>
          </li>
        ))}
      </ul>
    </details>
  )
}
