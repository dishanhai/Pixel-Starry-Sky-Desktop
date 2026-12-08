import type { AgentRun } from '@pixelsky/protocol'
import { cn } from '@/ui'
import { useI18n } from '@/i18n/I18nProvider'
import { tr } from '../../../i18n/core'

export function AgnesModelBadge({ source }: { source: AgentRun['modelSource'] }) {
  useI18n()
  const rejected = source === 'agnes-unadopted'
  if (source !== 'agnes' && source !== 'agnes-match' && !rejected) return null
  const confirmed = source === 'agnes'
  return (
    <span
      data-agent-source={source}
      title={source === 'agnes-match' ? tr('subagent.box.agnesMatchHint') : undefined}
      className={cn(
        'shrink-0 rounded px-1.5 text-label font-medium',
        rejected ? 'bg-surface text-fg-muted' : 'text-accent-fg',
        confirmed ? 'bg-accent-soft' : source === 'agnes-match' && 'border border-dashed border-accent/55',
      )}
    >
      {tr(confirmed ? 'subagent.box.agnes' : rejected ? 'subagent.box.agnesUnadopted' : 'subagent.box.agnesMatch')}
    </span>
  )
}
