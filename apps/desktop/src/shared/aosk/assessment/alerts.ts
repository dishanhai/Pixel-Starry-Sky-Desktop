import { writeRisk } from './evidence'
import type { WriteObservations } from './write-observation'
import type { AoskEntry } from '../../types/ai'
import type { MonitorRecord, Report } from './record'
import { incidentsForTurn, incidentLevel, type SupervisionIncident } from './incidents'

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

export function alertKey(record: MonitorRecord, report: Report, entry: AoskEntry): string {
  const scope = report.taskId && report.taskId !== 'session'
    ? [report.taskId, report.planRevision ?? record.task?.revision]
    : [report.userItemId ?? report.goal]
  const write = entry.origin === 'record' && entry.finding?.category === 'unexpected_write'
  return JSON.stringify([scope, entry.finding?.category ?? entry.text,
    entry.finding?.severity, entry.finding?.needsUser, entry.origin,
    entry.write ? [entry.write.key ?? entry.write.reported, entry.write.operation, entry.write.permission, writeRisk(entry.write)]
      : write ? entry.text : [...entry.evidenceIds].sort()])
}

function currentSupervision(record: MonitorRecord, report: Report, userItemId?: string): boolean {
  const task = record.task
  if (report.role !== 'supervise' && report.role !== 'judge') return false
  if (report.taskId ? report.taskId !== (task?.id ?? 'session') : task && report.goal !== task.spec.goal) return false
  if (task) return report.planRevision === undefined || report.planRevision === task.revision
  return Boolean(userItemId && report.userItemId === userItemId)
}

export function latestSupervisionReceipt(record: MonitorRecord, userItemId?: string): Report | undefined {
  return record.reports.findLast(report => report.role === 'supervise' &&
    currentSupervision(record, report, userItemId) &&
    (report.reportedModel !== undefined || report.entries.some(entry => entry.origin === 'model') || (
      report.model && !['L0', '模型未回报', 'Model unreported'].includes(report.model)
    )))
}

export function supervisionAlerts(
  record: MonitorRecord, userItemId: string | undefined, dismissed: ReadonlySet<string>,
  observations?: WriteObservations,
) {
  const alerts: { key: string; report: Report; entry: AoskEntry; incident?: SupervisionIncident }[] = []
  const seen = new Map<string, AoskEntry>()
  const grouped = incidentsForTurn(record, userItemId)
  const reports = new Map(record.reports.map(report => [report.id, report]))
  for (const incident of grouped) {
    if (incident.level < 2 || incidentLevel(incident.entry) < 2 || incident.state === 'resolved' || dismissed.has(incident.id)) continue
    const report = reports.get(incident.reportId) ?? {
      id: incident.reportId, role: 'supervise', goal: record.task?.spec.goal ?? '',
      at: incident.firstAt, model: '', usage: null, entries: [],
    }
    alerts.push({ key: incident.id, report, entry: { ...incident.entry, evidenceIds: incident.refs.slice(-12) }, incident })
  }
  const isWrite = (e: AoskEntry) => e.origin === 'record' && e.finding?.category === 'unexpected_write'
  const relevantWrite = (e: AoskEntry) => {
    if (!observations || !isWrite(e) || e.write) return true
    // Historical blanket warnings remain in diagnostics. Only confirmed risk merits a current alert.
    return e.evidenceIds.some(id => observations[id]?.some(target => target.sensitive || target.permission === 'outside'))
  }
  for (const report of [...record.reports].reverse()) {
    if (!currentSupervision(record, report, userItemId)) continue

    for (const entry of report.entries) {
      if (record.incidents && !(isWrite(entry) && !entry.write)) continue
      if (entry.kind !== 'risk' || !entry.evidenceIds.some(id => id !== 'goal' && !id.startsWith('aosk-plan-'))) continue
      const important = entry.finding?.needsUser || ['high', 'critical'].includes(entry.finding?.severity ?? '')
        || priority(entry) < 3 || entry.origin === 'record'
      if (!important || (entry.origin !== 'record' && entry.confidence < 0.75)) continue
      if (!relevantWrite(entry)) continue
      const key = alertKey(record, report, entry)
      if (dismissed.has(key)) continue
      const previous = seen.get(key)
      if (previous) {
        previous.evidenceIds = [...new Set([...previous.evidenceIds, ...entry.evidenceIds])].slice(0, 12)
        continue
      }
      const displayed = { ...entry }
      seen.set(key, displayed)
      alerts.push({ key, entry: displayed, report })
    }
  }
  return alerts.sort((a, b) => incidentLevel(b.entry) - incidentLevel(a.entry) || priority(a.entry) - priority(b.entry))
}

export function legacyWriteRefs(record: MonitorRecord, userItemId: string | undefined): string[] {
  const refs = new Set<string>()
  for (const report of [...record.reports].reverse()) {
    if (!currentSupervision(record, report, userItemId)) continue
    for (const entry of report.entries) {
      if (entry.origin !== 'record' || entry.write || entry.finding?.category !== 'unexpected_write') continue
      for (const id of entry.evidenceIds) {
        if (refs.size >= 128) return [...refs]
        refs.add(id)
      }
    }
  }
  return [...refs]
}
