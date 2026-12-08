import { isTask, type Task } from '..'
import {
  AOSK_ENTRY_KINDS,
  AOSK_ROLES,
  type AoskEntry,
  type AoskRole,
  type AiUsage,
  type AiChannelRequest,
} from '../../types/ai'

export interface Correction {
  taskId: string
  signature: string
  paused: boolean
  dismissed?: boolean
  action: 'pause' | 'escalate' | 'report'
}
export interface Report {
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
  model: string
  entries: AoskEntry[]
  usage: AiUsage | null
  correction?: Correction
}
export interface MonitorRecord {
  backgroundRoutes?: BackgroundRoutes
  backgroundClaim?: { id: string; role: 'supervise' | 'distill'; goal: string; last: string }
  stageTimeout?: number | null
  version: 1
  flowRef?: { channelId: string; messageId: string }
  task: Task | null
  supervise: boolean
  distill: boolean
  reports: Report[]
  supervisorGuard?: { taskId: string; attempts: number; lastAt: number }
  autoReviewKey?: string
  seen: Partial<Record<'supervise' | 'distill', string>>
  activeDispatch: { id: string; stageId: string } | null
}
export interface BackgroundRoutes {
  language: 'zh' | 'en'
  account: string | null
  models: Partial<Record<'supervise' | 'judge' | 'distill' | 'review', Omit<AiChannelRequest, 'requestId'>>>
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
  if (
    !v.reports.every(
      r =>
        obj(r) &&
        typeof r.id === 'string' &&
        typeof r.goal === 'string' &&
        typeof r.model === 'string' &&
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
