import type { AoskEntry } from '../../types/ai'
import type { MonitorRecord, Report } from './record'

export const SUPERVISION_CATEGORIES = [
  'goal_drift', 'defensive_report', 'unexpected_write', 'redundant_code', 'temporary_files', 'code_simplicity',
  'progress', 'quality', 'timeliness', 'risk', 'cost',
] as const

const priority = (e: AoskEntry) => {
  if (e.finding?.severity === 'critical') return 0
  if (e.finding?.category === 'goal_drift') return 1
  if (e.finding?.category === 'unexpected_write') return 1
  if (e.finding?.category === 'defensive_report') return 2
  return 3
}

export function supervisionAlerts(record: MonitorRecord, userItemId: string | undefined, dismissed: ReadonlySet<string>) {
  const alerts: { key: string; report: Report; entry: AoskEntry }[] = []
  const seen = new Set<string>()
  const task = record.task
  for (const report of [...record.reports].reverse()) {
    if (report.role !== 'supervise' && report.role !== 'judge') continue
    if (report.taskId ? report.taskId !== (task?.id ?? 'session') : task && report.goal !== task.spec.goal) continue
    if (task && report.planRevision !== undefined && report.planRevision !== task.revision) continue
    if (!task && (!userItemId || report.userItemId !== userItemId)) continue

    for (const entry of report.entries) {
      if (entry.kind !== 'risk' || !entry.evidenceIds.some(id => id !== 'goal' && !id.startsWith('aosk-plan-'))) continue
      const important = entry.finding?.needsUser || ['high', 'critical'].includes(entry.finding?.severity ?? '')
        || priority(entry) < 3 || entry.origin === 'record'
      if (!important || (entry.origin !== 'record' && entry.confidence < 0.75)) continue
      const key = JSON.stringify([entry.finding?.category ?? entry.text, [...entry.evidenceIds].sort()])
      if (seen.has(key) || dismissed.has(key)) continue
      seen.add(key)
      alerts.push({ key, entry, report })
    }
  }
  return alerts.sort((a, b) => priority(a.entry) - priority(b.entry)).slice(0, 3)
}
