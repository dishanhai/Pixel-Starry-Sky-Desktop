import { isTask, type Task } from '..'
import {
  AOSK_ENTRY_KINDS,
  AOSK_ROLES,
  type AoskEntry,
  type AoskRole,
  type AiUsage,
  type AiChannelRequest,
} from '../../types/ai'
import type { SupervisionIncident } from './incidents'

export interface Correction {
  taskId: string
  signature: string
  paused: boolean
  dismissed?: boolean
  action: 'pause' | 'escalate' | 'report'
}
export interface Report {
  purpose?: 'change-review'
  issue?: 'route_unavailable'
  delivery?: 'background'
  stageId?: string
  taskId?: string
  planRevision?: number
  userItemId?: string
  engine?: string
  id: string
  role: AoskRole
  goal: string
  at: number
  /** Legacy/model-source label (also used for L0 rules); never evidence of the executing model. */
  model: string
  callId?: string
  identityReviewRequired?: true
  requestedModel?: string
  reportedModel?: string | null
  entries: AoskEntry[]
  usage: AiUsage | null
  correction?: Correction
}
export function reportModelFields(result: { callId?: string; requestedModel?: string; reportedModel?: string | null }) {
  const reportedModel = result.reportedModel?.trim() || null
  return { model: reportedModel ?? '', callId: result.callId, requestedModel: result.requestedModel, reportedModel }
}
export interface MonitorRecord {
  backgroundRoutes?: BackgroundRoutes
  backgroundClaim?: { id: string; role: 'supervise' | 'distill'; goal: string; last: string; at?: number }
  stageTimeout?: number | null
  lastRuleCheck?: { at: number; evidenceCount: number; findingCount: number }
  version: 1
  flowRef?: { channelId: string; messageId: string }
  task: Task | null
  supervise: boolean
  distill: boolean
  reports: Report[]
  incidents?: SupervisionIncident[]
  supervisorGuard?: { taskId: string; attempts: number; lastAt: number }
  autoReviewKey?: string
  autoReviewRetry?: { key: string; attempts: number; nextAt: number }
  seen: Partial<Record<'supervise' | 'distill', string>>
  activeDispatch: { id: string; stageId: string } | null
}
export interface BackgroundRoutes {
  language: 'zh' | 'en'
  account: string | null
  route?: Omit<AiChannelRequest, 'requestId'> | null
  /** Legacy records only. Never pick arbitrarily between different previously saved channels. */
  models?: Partial<Record<'supervise' | 'judge' | 'distill' | 'review', Omit<AiChannelRequest, 'requestId'>>>
}
export function backgroundModel(config: BackgroundRoutes | undefined): BackgroundRoutes['route'] {
  if (!config || config.route !== undefined) return config?.route
  const routes = Object.values(config.models ?? {}).filter(route => !!route)
  const first = routes[0]
  if (!first) return null
  return routes.every(route => route.source === first.source && route.model === first.model &&
    route.providerId === first.providerId && JSON.stringify(route.groups) === JSON.stringify(first.groups))
    ? first
    : null
}
export const emptyRecord = (): MonitorRecord => ({
  version: 1,
  task: null,
  supervise: false,
  distill: false,
  reports: [],
  seen: {},
  activeDispatch: null,
})

const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
export function readRecord(v: unknown, session: string): MonitorRecord | null {
  if (
    !obj(v) ||
    v.version !== 1 ||
    (v.flowRef !== undefined &&
      (!obj(v.flowRef) || typeof v.flowRef.channelId !== 'string' || typeof v.flowRef.messageId !== 'string')) ||
    !(v.task === null || (isTask(v.task) && v.task.sessionId === session)) ||
    typeof v.supervise !== 'boolean' ||
    typeof v.distill !== 'boolean' ||
    !obj(v.seen) ||
    !Object.values(v.seen).every(x => typeof x === 'string') ||
    !(
      v.activeDispatch === null ||
      (obj(v.activeDispatch) && typeof v.activeDispatch.id === 'string' && typeof v.activeDispatch.stageId === 'string')
    ) ||
    !Array.isArray(v.reports)
  )
    return null
  if (v.incidents !== undefined && (!Array.isArray(v.incidents) || !v.incidents.every(i =>
    obj(i) && typeof i.id === 'string' && typeof i.fingerprint === 'string' && typeof i.taskId === 'string'
    && typeof i.firstAt === 'number' && typeof i.lastAt === 'number' && typeof i.count === 'number'
    && [1, 2, 3].includes(Number(i.level)) && Array.isArray(i.refs) && Array.isArray(i.observations)
    && obj(i.entry) && typeof i.entry.text === 'string'))) return null
  if (
    !v.reports.every(
      r =>
        obj(r) &&
        typeof r.id === 'string' &&
        typeof r.goal === 'string' &&
        typeof r.model === 'string' &&
        (r.callId === undefined || typeof r.callId === 'string') &&
        (r.identityReviewRequired === undefined || r.identityReviewRequired === true) &&
        (r.requestedModel === undefined || typeof r.requestedModel === 'string') &&
        (r.reportedModel == null || typeof r.reportedModel === 'string') &&
        typeof r.at === 'number' &&
        AOSK_ROLES.some(x => x === r.role) &&
        Array.isArray(r.entries) &&
        r.entries.every(
          e =>
            obj(e) &&
            typeof e.text === 'string' &&
            AOSK_ENTRY_KINDS.some(x => x === e.kind) &&
            (e.finding === undefined ||
              (obj(e.finding) &&
                typeof e.finding.category === 'string' &&
                typeof e.finding.impact === 'string' &&
                typeof e.finding.recommendation === 'string' &&
                typeof e.finding.needsUser === 'boolean' &&
                ['low', 'medium', 'high', 'critical'].includes(String(e.finding.severity)))) &&
            Array.isArray(e.evidenceIds) &&
            e.evidenceIds.every(x => typeof x === 'string'),
        ),
    )
  )
    return null
  const guard = v.supervisorGuard
  if (
    guard !== undefined &&
    (!obj(guard) ||
      typeof guard.taskId !== 'string' ||
      !Number.isSafeInteger(guard.attempts) ||
      (guard.attempts as number) < 0 ||
      (guard.attempts as number) > 3 ||
      typeof guard.lastAt !== 'number' ||
      !Number.isFinite(guard.lastAt))
  )
    return null
  return v as unknown as MonitorRecord
}
