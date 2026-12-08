import { useState } from 'react'
import { ShieldAlert } from 'lucide-react'
import { tr } from '@/i18n/core'
import { navigateToItem } from '@/features/search/navigation'
import { supervisionAlerts } from '../../../../../shared/aosk/assessment/alerts'
import type { MonitorRecord } from './record'
import { EvidenceLink } from './EvidenceLink'

export function SupervisionAlert({ id, record, userItemId, reveal }: {
  id: string
  record: MonitorRecord
  userItemId?: string
  reveal?: () => void
}) {
  const [dismissed, dismiss] = useState<ReadonlySet<string>>(() => new Set())
  const alerts = supervisionAlerts(record, userItemId, dismissed)
  if (!alerts.length) return null
  return (
    <aside className="mx-3 mb-2 max-h-48 shrink-0 overflow-auto rounded-lg border border-line-card bg-surface px-3 py-2"
      aria-label={tr('aosk.alert.title')} aria-live="polite">
      <div className="flex items-center gap-2 text-meta font-semibold text-warn-fg">
        <ShieldAlert size={15} aria-hidden="true" />{tr('aosk.alert.title')}
      </div>
      {alerts.map(({ entry, key, report }) => (
        <article key={key} className="mt-2 text-meta">
          <div className="flex items-start gap-2">
            <p className="min-w-0 flex-1 whitespace-pre-wrap break-words text-fg">{entry.text}</p>
            <button type="button" className="shrink-0 text-fg-muted hover:underline"
              onClick={() => dismiss(prev => new Set([...prev, key]))}>{tr('aosk.alert.dismiss')}</button>
          </div>
          {entry.finding?.recommendation && <p className="break-words text-fg-muted">{entry.finding.recommendation}</p>}
          <div className="flex flex-wrap gap-x-2 text-fg-muted">
            {entry.evidenceIds.map(ref => (
              <EvidenceLink key={ref} id={ref} goal={report.goal} reports={record.reports} task={record.task}
                reveal={target => { reveal?.(); requestAnimationFrame(() => navigateToItem(id, target)) }} />
            ))}
          </div>
        </article>
      ))}
    </aside>
  )
}
