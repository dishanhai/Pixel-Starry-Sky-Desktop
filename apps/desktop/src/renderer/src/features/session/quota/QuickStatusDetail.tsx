import { ChevronRight } from 'lucide-react'
import type { TurnUsage } from '@pixelsky/protocol'
import { useSettings } from '@/features/settings/SettingsProvider'
import { tr } from '@/i18n/core'
import type { SessionUsage } from '@/features/panel/overview/overviewModel'
import { shortModel } from '../live/agentTrace'
import { replyStatParts } from '../turnStatsData'

export function quickStatusParts(usage: SessionUsage | null, live?: TurnUsage | null): string[] {
  const observed = live === undefined ? usage?.usage : live
  if (!observed) return []
  const cache = observed.codexCache?.main
  const parts = replyStatParts(observed).parts
  const cacheText = cache
    ? cache.read !== null && cache.input > 0
      ? tr('quota.quick.cache', { p0: ((cache.read / cache.input) * 100).toFixed(1) })
      : undefined
    : parts.find(part => part.key === 'cacheHitRate')?.text
  const speed = parts.find(part => part.key === 'speed')?.text
  return [speed, cacheText].filter((part): part is string => !!part)
}

export function LiveTurnUsage({ usage }: { usage: TurnUsage | null }) {
  const parts = usage
    ? replyStatParts(usage).parts.filter(part =>
        ['totalTokens', 'outputTokens', 'cacheHitRate', 'speed', 'firstToken', 'elapsed'].includes(part.key),
      )
    : []
  return (
    <div data-live-turn-usage className="mt-1 text-label text-fg-secondary">
      <p className="font-medium">{tr('session.usage.live')}</p>
      {parts.length ? (
        <ul className="flex flex-wrap gap-x-2.5 gap-y-0.5 tabular-nums">
          {parts.map(part => (
            <li key={part.key} title={part.title}>
              {part.key === 'elapsed'
                ? tr('quota.quick.elapsed', { p0: part.text })
                : part.key === 'firstToken'
                  ? tr('quota.quick.fastestFirst', { p0: part.text })
                  : part.text}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-fg-faint">{tr('session.usage.waitingForReport')}</p>
      )}
    </div>
  )
}

export function QuickStatusDetail({
  usage,
  live,
  model,
  effort,
  onClose,
}: {
  usage: SessionUsage | null
  live?: TurnUsage | null
  model?: string | null
  effort?: string | null
  onClose: () => void
}) {
  const settings = useSettings()
  const liveTotal = live && replyStatParts(live).parts.find(part => part.key === 'totalTokens')?.text
  const parts = (usage ? replyStatParts(usage.usage).parts : []).filter(
    part =>
      ['speed', 'cacheHitRate', 'firstToken', 'requests', 'totalTokens', 'cost', 'elapsed'].includes(part.key) &&
      (part.key !== 'elapsed' || !!usage?.usage.durationMs),
  )
  return (
    <details aria-label={tr('session.usage.title')} className="group my-2 rounded-md border border-line-subtle px-2 py-1.5">
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-0.5 [&::-webkit-details-marker]:hidden">
        <ChevronRight size={13} aria-hidden className="shrink-0 text-fg-muted group-open:rotate-90" />
        <span className="text-meta font-medium">{tr('session.usage.title')}</span>
        {model && (
          <span title={model} className="break-all text-label text-fg-muted">
            {shortModel(model)}
          </span>
        )}
        {effort && <span className="break-all text-label text-fg-muted">{effort}</span>}
        {live !== undefined && (
          <span data-live-usage-summary className="min-w-0 break-all text-label text-fg-secondary tabular-nums">
            {liveTotal
              ? tr('session.usage.liveSummary', { count: liveTotal })
              : tr('session.usage.liveWaitingShort')}
          </span>
        )}
      </summary>
      {live !== undefined && <LiveTurnUsage usage={live} />}
      {live !== undefined && parts.length > 0 && (
        <p className="mt-1 text-label text-fg-muted">{tr('session.usage.settled')}</p>
      )}
      {parts.length ? (
        <ul className="mt-1 flex flex-wrap gap-x-2.5 gap-y-0.5 text-label text-fg-secondary tabular-nums">
          {parts.map(part => (
            <li key={part.key} title={part.title}>
              {part.key === 'elapsed'
                ? tr('quota.quick.elapsed', { p0: part.text })
                : part.key === 'firstToken'
                  ? tr('quota.quick.fastestFirst', { p0: part.text })
                  : part.text}
            </li>
          ))}
        </ul>
      ) : live === undefined ? (
        <p className="mt-1 text-label text-fg-faint">{tr('session.usage.empty')}</p>
      ) : null}
      {usage && (
        <button
          type="button"
          onClick={() => {
            onClose()
            settings.openSettings('usage')
          }}
          className="mt-1 rounded-sm text-label text-accent-fg hover:underline"
        >
          {tr('overview.usagePage')}
        </button>
      )}
    </details>
  )
}
