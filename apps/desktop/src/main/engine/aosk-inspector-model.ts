import type { AoskInspectorReading } from '../../shared/types/aosk-inspector'

const row = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
const count = (v: unknown): number | null => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null
const str = (value: unknown, max = 240) => typeof value === 'string' ? value.slice(0, max) : ''
const states = ['ready', 'running', 'paused', 'awaiting_verification', 'failed', 'cancelled', 'completed']
const stageStates = ['pending', 'running', 'awaiting_verification', 'failed', 'verified', 'unconfirmed']
const modes = ['automatic', 'hybrid', 'staged']

/** Projection of the AOSK v1 persisted envelope. Never forward prompts, route credentials, or raw reports. */
export function projectAoskInspector(value: unknown, sessionId: string): AoskInspectorReading {
  const envelope = row(value)
  const record = row(envelope?.data)
  const revision = count(envelope?.revision)
  const updatedAt = count(envelope?.updatedAt)
  if (!record || revision === null || record.version !== 1 || typeof record.supervise !== 'boolean'
    || typeof record.distill !== 'boolean' || !Array.isArray(record.reports)) return { status: 'unavailable' }
  const task = row(record.task)
  let plan: Extract<AoskInspectorReading, { status: 'confirmed' }>['task'] = null
  if (record.task !== null) {
    const mode = str(task?.mode), state = str(task?.state), planRevision = count(task?.revision)
    const spec = row(task?.spec)
    if (!task || task.schemaVersion !== 1 || task.sessionId !== sessionId
      || !modes.includes(mode) || !states.includes(state) || planRevision === null
      || typeof spec?.goal !== 'string' || !Array.isArray(task.stages) || !task.stages.length
      || !Array.isArray(task.checkpoints)) return { status: 'unavailable' }
    const stages = task.stages.map(row)
    if (stages.some(s => !s || typeof s.title !== 'string' || !stageStates.includes(str(s.state))))
      return { status: 'unavailable' }
    const current = stages.find(s => s?.state === 'running')
      ?? stages.find(s => s?.state === 'awaiting_verification' || s?.state === 'unconfirmed')
      ?? stages.find(s => s?.state === 'failed')
    const checkpoint = row(task.checkpoints.at(-1))
    const at = count(checkpoint?.at), rev = count(checkpoint?.revision)
    plan = {
      mode, state, revision: planRevision, goal: str(spec.goal), total: stages.length,
      verified: stages.filter(s => s?.state === 'verified').length,
      budget: count(task.budget), spent: count(task.spent),
      current: current ? { title: str(current.title), state: str(current.state) } : null,
      checkpoint: at !== null && rev !== null ? { at, revision: rev } : null,
    }
  }
  const reports: unknown[] = record.reports
  const latest = (role: string) => reports
    .map(row).filter(r => r?.role === role && count(r?.at) !== null && typeof r?.model === 'string'
      && !['L0', 'AOSK', '模型未回报', 'Model unreported'].includes(r.model) && Array.isArray(r?.entries))
    .reduce<Record<string, unknown> | null>((recent, r) =>
      !recent || Number(r!.at) >= Number(recent.at) ? r : recent, null)
  const supervisor = latest('supervise')
  const findings = supervisor ? (supervisor.entries as unknown[]).map(e => row(row(e)?.finding)).filter(f => f !== null) : []
  const refine = latest('distill')
  const identity = (report: Record<string, unknown>) => ({
    model: str(report.reportedModel, 120) || null,
    requestedModel: str(report.requestedModel, 120) || null,
  })
  const check = row(record.lastRuleCheck)
  const lastRuleAt = count(check?.at), evidenceCount = count(check?.evidenceCount), findingCount = count(check?.findingCount)
  return {
    status: 'confirmed', revision, updatedAt, supervise: record.supervise, distill: record.distill, task: plan,
    ...(lastRuleAt !== null && evidenceCount !== null && findingCount !== null
      ? { rules: { at: lastRuleAt, evidenceCount, findingCount } } : {}),
    supervision: supervisor ? { ...identity(supervisor), at: Number(supervisor.at),
      findings: findings.length, needsUser: findings.filter(f => f.needsUser === true).length } : null,
    refinement: refine ? { ...identity(refine), at: Number(refine.at) } : null,
  }
}
