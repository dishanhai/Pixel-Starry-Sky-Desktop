import type { AoskEntry } from '../../types/ai'
import type { MonitorRecord, Report } from './record'
import { writeRisk } from './evidence'

export type IncidentLevel = 0 | 1 | 2 | 3
export type IncidentState = 'detected' | 'analyzing' | 'action_required' | 'auto_resolving' | 'verifying' | 'resolved' | 'escalated'

export interface SupervisionIncident {
  id: string
  fingerprint: string
  taskId: string
  userItemId?: string
  planRevision?: number
  state: IncidentState
  falsePositiveAt?: number
  recheckedAt?: number
  recheckVerified?: boolean
  level: IncidentLevel
  firstAt: number
  lastAt: number
  count: number
  refs: string[]
  observations: string[]
  reportId: string
  entry: AoskEntry
}

const WINDOW = 30 * 60 * 1000
const LIMIT = 128
const REPLAY_MEMORY = 512

export function incidentLevel(entry: AoskEntry): IncidentLevel {
  if (entry.receipt || (entry.origin === 'record' && !entry.finding && !entry.write)) return 0
  const finding = entry.finding
  const severity = entry.assessment?.severity ?? finding?.severity
  if (entry.assessment?.needsUser || finding?.needsUser || severity === 'critical' || entry.write?.sensitive) return 3
  if (entry.kind === 'failure' || severity === 'high' || (entry.assessment?.needsCorrection && entry.assessment.status === 'action_required'
    && entry.assessment.relevance === 'in_scope')) return 2
  if (entry.kind === 'risk' || (entry.kind === 'pending' && entry.write)) return 1
  return 0
}

export function incidentFingerprint(report: Report, entry: AoskEntry): string {
  const scope = report.taskId && report.taskId !== 'session'
    ? [report.taskId, report.planRevision ?? null]
    : ['session', report.userItemId ?? report.goal.slice(0, 256)]
  const category = entry.assessment?.category ?? entry.finding?.category ?? entry.kind
  const write = entry.write
  const subject = write
    ? [write.key ?? write.reported, write.operation, write.scope, write.permission, writeRisk(write)]
    : entry.observationId ?? [entry.text.trim().replace(/\s+/g, ' '), entry.finding?.impact, entry.finding?.recommendation]
  return JSON.stringify([scope, category, entry.origin, entry.assessment?.severity ?? entry.finding?.severity, incidentLevel(entry), subject])
}

/** One observation can be replayed by multiple assessments. A later distinct receipt may reopen a resolved issue. */
export function observeReport(previous: readonly SupervisionIncident[], report: Report): SupervisionIncident[] {
  if (report.role !== 'supervise' && report.role !== 'judge' && report.role !== 'review') return [...previous]
  const incidents = [...previous]
  const latest = new Map(incidents.map((incident, index) => [incident.fingerprint, index]))
  for (const [entryIndex, entry] of report.entries.entries()) {
    const level = incidentLevel(entry)
    if (!level || (entry.origin === 'record' && entry.finding?.category === 'unexpected_write' && !entry.write)) continue
    if (entry.origin === 'model' && (entry.confidence < 0.75 || !entry.evidenceIds.some(id => id !== 'goal' && !id.startsWith('aosk-plan-')))) continue
    const fingerprint = incidentFingerprint(report, entry)
    const receipt = JSON.stringify(entry.observationId ? [entry.observationId] : [...new Set(entry.evidenceIds)].sort())
    const previousIndex = latest.get(fingerprint)
    const current = previousIndex === undefined ? undefined : incidents[previousIndex]
    if (current?.observations.includes(receipt)) continue
    if (current && current.state !== 'resolved' && report.at <= current.lastAt + WINDOW) {
      incidents[previousIndex!] = {
        ...current,
        lastAt: Math.max(current.lastAt, report.at),
        count: current.count + 1,
        refs: [...new Set([...current.refs, ...entry.evidenceIds])].slice(-REPLAY_MEMORY),
        observations: [...current.observations, receipt].slice(-REPLAY_MEMORY),
      }
      continue
    }
    latest.set(fingerprint, incidents.length)
    incidents.push({
      id: report.id + ':' + entryIndex,
      fingerprint,
      taskId: report.taskId ?? 'session',
      userItemId: report.userItemId,
      planRevision: report.planRevision,
      state: level === 3 ? 'action_required' : 'detected',
      level,
      firstAt: report.at,
      lastAt: report.at,
      count: 1,
      refs: [...entry.evidenceIds],
      observations: [receipt],
      reportId: report.id,
      entry,
    })
  }
  // Retain actionable incidents ahead of stale low-risk history. Raw receipts are in the report archive.
  if (incidents.length <= LIMIT) return incidents
  const retained = new Set(incidents.filter(i => i.level === 3 && i.state !== 'resolved').map(i => i.id))
  for (let index = incidents.length - 1; index >= 0 && retained.size < LIMIT; index--) retained.add(incidents[index]!.id)
  return incidents.filter(incident => retained.has(incident.id))
}

export function incidentsForTurn(record: MonitorRecord, userItemId?: string): SupervisionIncident[] {
  return (record.incidents ?? []).filter(incident => record.task
    ? incident.taskId === record.task.id && incident.planRevision === record.task.revision
    : incident.taskId === 'session' && incident.userItemId === userItemId)
}
