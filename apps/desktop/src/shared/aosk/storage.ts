import type { Task } from './types'
import { isExecutionRoute } from './execution'

type Row = Record<string, unknown>
const row = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v)
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every(i => typeof i === 'string')
const count = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
const optionalCount = (v: unknown): boolean => v === null || count(v)
const planStage = (v: unknown): v is Row =>
  row(v) &&
  typeof v.id === 'string' &&
  typeof v.title === 'string' &&
  strings(v.dependsOn) &&
  strings(v.acceptance) &&
  (v.execution === undefined || isExecutionRoute(v.execution)) &&
  (v.priority === undefined ||
    (typeof v.priority === 'number' && Number.isInteger(v.priority) && Math.abs(v.priority) <= 9)) &&
  (v.resources === undefined || strings(v.resources))
const stage = (v: unknown): v is Row =>
  planStage(v) &&
  count(v.attempt) &&
  strings(v.evidence) &&
  (v.requireReview === undefined || typeof v.requireReview === 'boolean') &&
  (v.review === undefined ||
    (row(v.review) &&
      (typeof v.review.model === 'string' || (v.review.model === null && typeof v.review.callId === 'string' && !!v.review.callId)) &&
      (v.review.callId === undefined || typeof v.review.callId === 'string') &&
      typeof v.review.reportId === 'string' &&
      strings(v.review.evidence))) &&
  (v.turnId === null || typeof v.turnId === 'string') &&
  optionalCount(v.spent) &&
  ['pending', 'running', 'awaiting_verification', 'verified', 'failed', 'unconfirmed'].includes(String(v.state))
const stages = (v: unknown): boolean => {
  if (!Array.isArray(v) || !v.length) return false
  const seen = new Set<string>()
  return v.every(s => {
    if (
      !stage(s) ||
      typeof s.id !== 'string' ||
      seen.has(s.id) ||
      !strings(s.dependsOn) ||
      !s.dependsOn.every(d => seen.has(d))
    )
      return false
    seen.add(s.id)
    return true
  })
}

export function isTask(v: unknown): v is Task {
  if (
    !row(v) ||
    v.schemaVersion !== 1 ||
    typeof v.id !== 'string' ||
    typeof v.sessionId !== 'string' ||
    !count(v.revision) ||
    !optionalCount(v.spent) ||
    !optionalCount(v.budget) ||
    (v.budgetPolicy !== undefined && v.budgetPolicy !== 'dispatch' && v.budgetPolicy !== 'hard') ||
    !row(v.usageByTurn) ||
    !Object.values(v.usageByTurn).every(count) ||
    !stages(v.stages)
  )
    return false
  if (
    !['automatic', 'hybrid', 'staged'].includes(String(v.mode)) ||
    !['ready', 'running', 'paused', 'awaiting_verification', 'failed', 'cancelled', 'completed'].includes(
      String(v.state),
    )
  )
    return false
  const spec = v.spec
  return (
    row(spec) &&
    typeof spec.goal === 'string' &&
    typeof spec.original === 'string' &&
    typeof spec.instruction === 'string' &&
    strings(spec.explicit) &&
    strings(spec.inferred) &&
    strings(spec.contextRefs) &&
    strings(spec.acceptance) &&
    (spec.facts === undefined ||
      (Array.isArray(spec.facts) &&
        spec.facts.every(
          f =>
            row(f) &&
            typeof f.text === 'string' &&
            typeof f.ref === 'string' &&
            ['scope', 'hard', 'soft', 'deliverable', 'acceptance', 'risk'].includes(String(f.kind)) &&
            ['user', 'history', 'inferred', 'model'].includes(String(f.origin)),
        ))) &&
    (v.preference === undefined || ['balanced', 'economy', 'quality'].includes(String(v.preference))) &&
    Array.isArray(v.events) &&
    v.events.every((e, i) => row(e) && e.seq === i + 1 && count(e.at) && typeof e.type === 'string') &&
    Array.isArray(v.plans) &&
    v.plans.every(
      p =>
        row(p) &&
        count(p.revision) &&
        typeof p.goal === 'string' &&
        Array.isArray(p.stages) &&
        p.stages.every(planStage),
    ) &&
    Array.isArray(v.checkpoints) &&
    v.checkpoints.every(
      c =>
        row(c) &&
        typeof c.id === 'string' &&
        count(c.at) &&
        count(c.eventSeq) &&
        count(c.revision) &&
        typeof c.goal === 'string' &&
        stages(c.stages),
    )
  )
}
