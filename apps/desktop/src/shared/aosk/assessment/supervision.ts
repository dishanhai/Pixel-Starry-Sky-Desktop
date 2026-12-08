import type { Item } from '@pixelsky/protocol'
import type { AoskEntry, AoskModelRequest, AoskModelResult } from '../../types/ai'
import { transition } from '..'
import { aiMessages } from '../../i18n/aiMessages'
import { reportModelFields, type MonitorRecord, type Report } from './record'
import { publicEvidence, writeRisk } from './evidence'
import { isProtectedWrite, type WriteObservations, type WriteObservation } from './write-observation'
import { exactChecks, acceptedReceipts, reviewEvidence } from './acceptance'
import { observeReport } from './incidents'

const TEST_COMMAND =
  /(?:^|\s)(?:vitest|jest|pytest|go\s+test|cargo\s+test|(?:npm|pnpm|yarn|gradlew(?:\.bat)?|mvn(?:w)?)\s+(?:run\s+)?(?:[\w:.-]*test[\w:.-]*|check))\b/i
const PASS =
  /(?:all (?:\d+ )?tests (?:have )?pass(?:ed)?\b|全部测试(?:均|已)?通过|所有测试(?:均|已)?通过|测试全部通过)/i
const NEGATED = /\b(?:not|never|if|unless|would|should|until|claimed)\b|并非|并未|如果|尚未|不能|声称|目标是/i
// Machine-checkable stdout or exit codes do not attest a requested model, or independence of two models.
const MODEL_IDENTITY = /(?:实际(?:执行|运行|使用)?|实跑)(?:的)?(?:模型|型号)|(?:不同|独立)(?:的)?(?:模型|型号)|模型(?:身份|独立性)|(?:actual|executing|different|distinct|independent)\s+models?\b|model (?:identity|independence)\b/i

/** Compare a completed assistant claim only with command receipts in the same visible turn. */
export function ruleFindings(
  items: readonly Item[],
  increment: ReadonlySet<string>,
  language: 'zh' | 'en' = 'zh',
  writes: WriteObservations = {},
): AoskEntry[] {
  let lastCheck: Extract<Item, { kind: 'command' }> | undefined
  const failures = new Map<string, string[]>()
  const findings: AoskEntry[] = []
  for (const item of items) {
    if (item.kind === 'user' && item.mode !== 'guidance') {
      lastCheck = undefined
      failures.clear()
      continue
    }
    if (item.kind === 'file_change' && item.status === 'completed' && increment.has(item.id)) {
      const targets = writes[item.id] ?? item.changes.filter(change => isProtectedWrite(change.path)).map(
        (change): WriteObservation => ({
          reported: change.path, display: change.path, operation: change.kind,
          scope: 'unresolved', permission: 'unknown', sensitive: true,
        }),
      )
      for (const target of targets) {
        const reason = writeRisk(target)
        if (!reason) continue
        const urgent = reason === 'protected' || reason === 'outside'
        findings.push({
          kind: urgent ? 'risk' : 'pending', origin: 'record', confidence: 1, evidenceIds: [item.id],
          write: target,
          text: aiMessages[`aoskRoute.write.${reason}`][language].replace('{path}', () => target.display),
          finding: { category: 'unexpected_write', severity: urgent ? 'high' : 'low', impact: '',
            recommendation: urgent ? aiMessages['aoskRoute.verifyWriteScope'][language] : '', needsUser: false },
        })
      }
    }
    if (
      item.kind === 'command' &&
      item.exitCode != null &&
      !['running', 'interrupted', 'declined'].includes(item.status)
    ) {
      if (TEST_COMMAND.test(item.command)) lastCheck = item
      const signature = item.command.trim()
      if (item.exitCode === 0) {
        failures.delete(signature)
        continue
      }
      const ids = failures.get(signature) ?? []
      ids.push(item.id)
      failures.set(signature, ids)
      if (ids.length === 3 && increment.has(item.id))
        findings.push({
          kind: 'risk',
          origin: 'record',
          text: aiMessages['aoskRoute.repeat'][language],
          confidence: 1,
          evidenceIds: [...ids],
          finding: { category: 'progress', severity: 'medium', impact: '', recommendation: '', needsUser: false },
        })
    }
    if (
      item.kind === 'assistant' &&
      item.status === 'completed' &&
      increment.has(item.id) &&
      lastCheck?.exitCode &&
      item.text.split(/[。\n.!?！？]/).some(s => PASS.test(s) && !NEGATED.test(s))
    ) {
      findings.push({
        kind: 'risk',
        origin: 'record',
        text: aiMessages['aoskRoute.conflict'][language],
        confidence: 0.95,
        evidenceIds: [lastCheck.id, item.id],
        finding: { category: 'defensive_report', severity: 'high', impact: '', recommendation: '', needsUser: false },
      })
    }
  }
  return findings
}
export function escalationKey(entries: readonly AoskEntry[]): string | null {
  const refs = entries
    .filter(e => e.kind === 'risk' && e.confidence >= 0.9)
    .flatMap(e => e.evidenceIds.filter(id => id !== 'goal'))
  return refs.length ? JSON.stringify([...new Set(refs)].sort()) : null
}
export function canEscalate(r: MonitorRecord, taskId: string, key: string, now: number): boolean {
  if (r.reports.some(p => p.correction?.taskId === taskId && p.correction.signature === key)) return false
  const g = r.supervisorGuard
  return !g || g.taskId !== taskId || (g.attempts < 3 && now - g.lastAt >= 60_000)
}

type Call = (
  input: Pick<AoskModelRequest, 'role' | 'goal' | 'language' | 'evidence'>,
  signal: AbortSignal,
) => Promise<AoskModelResult>
interface Assessment {
  input: Parameters<Call>[0]
  rulesOnly?: boolean
  routeUnavailable?: boolean
  writes?: WriteObservations
  signal: AbortSignal
  call: Call
  items: readonly Item[]
  scope: string
  current: () => MonitorRecord
  write: (edit: (r: MonitorRecord) => MonitorRecord) => Promise<void>
}

export async function supervisedAssessment({
  input,
  signal,
  call,
  items,
  scope,
  current,
  write,
  rulesOnly,
  routeUnavailable,
  writes,
}: Assessment): Promise<void> {
  const { role, goal, evidence } = input
  const currentUser = items.findLast(i => i.kind === 'user' && i.mode !== 'guidance')
  const reportScope = { taskId: scope, userItemId: currentUser?.id, planRevision: current().task?.revision }
  const last = evidence.at(-1)?.id
  const rules =
    role === 'supervise' ? ruleFindings(items, new Set(evidence.map(e => e.id)), input.language, writes) : []
  const active = () =>
    !signal.aborted &&
    (current().task?.id ?? 'session') === scope &&
    (!current().task || (current().task?.spec.goal === goal && current().task?.revision === reportScope.planRevision))
  const store = (r: MonitorRecord, row: Report, advance = false): MonitorRecord => {
    const report = { ...row, ...reportScope }
    return {
      ...r,
      reports: [...r.reports, report].slice(-128),
      incidents: observeReport(r.incidents ?? [], report),
      seen: advance && last && (role === 'supervise' || role === 'distill') ? { ...r.seen, [role]: last } : r.seen,
    }
  }
  async function recordFailure(failedRole: AoskModelRequest['role'], problem: string, issue?: Report['issue']) {
    if (!active()) return
    const at = Date.now()
    await write(r =>
      store(
        r,
        {
          id: crypto.randomUUID(),
          role: failedRole,
          issue,
          goal,
          at,
          model: aiMessages['aoskRoute.modelUnknown'][input.language],
          usage: null,
          entries: [
            {
              kind: 'failure',
              origin: 'record',
              confidence: 1,
              text: issue === 'route_unavailable' ? aiMessages['aoskRoute.selectModel'][input.language]
                : aiMessages['aoskRoute.callFailed'][input.language].replace('{reason}', problem),
              evidenceIds: last ? [last] : ['goal'],
            },
          ],
        },
      ),
    )
  }
  const hardBudget = current().task?.budget != null
  if (role === 'supervise' && evidence.length && active()) {
    const at = Date.now()
    await write(r => {
      const checked = { ...r, lastRuleCheck: { at, evidenceCount: evidence.length, findingCount: rules.length } }
      return rules.length ? store(checked, { id: crypto.randomUUID(), role, goal, at, model: 'L0', usage: null, entries: rules },
        rulesOnly || hardBudget) : checked
    })
  }
  if (hardBudget || rulesOnly) {
    if (role === 'supervise' && !rules.length && last)
      await write(r => ({ ...r, seen: { ...r.seen, supervise: last } }))
    if (hardBudget && !rulesOnly) throw Error(aiMessages['aoskRoute.budget'][input.language])
    return
  }
  if (signal.aborted) return
  if (routeUnavailable) {
    await recordFailure(role, 'model', 'route_unavailable')
    return
  }
  const initialTask = current().task
  const initialStage =
    role === 'review' ? initialTask?.stages.find(s => s.state === 'awaiting_verification') : undefined
  const checks = initialStage ? exactChecks(initialStage, items) : []
  const stage = initialStage ?? initialTask?.stages.find(s => s.state === 'running')
  const context = initialTask
    ? [
        {
          id: 'aosk-plan-' + initialTask.revision,
          text: JSON.stringify({
            goal: initialTask.spec.original.slice(0, 600),
            constraints: initialTask.spec.explicit.slice(0, 12),
            revision: initialTask.revision,
            mode: initialTask.mode,
            stage: stage?.title,
            stageState: stage?.state,
            verifiedStages: initialTask.stages.filter(s => s.state === 'verified').length,
            totalStages: initialTask.stages.length,
            tokenBudget: initialTask.budget,
            recordedTokens: initialTask.spent,
            latestStageEvent: initialTask.events.at(-1),
            acceptance: stage?.acceptance,
            resources: stage?.resources,
            remaining: initialTask.stages
              .filter(s => s.state !== 'verified')
              .slice(0, 8)
              .map(s => s.title),
          }).slice(0, 3200),
        },
      ]
    : []
  const recent = reviewEvidence(checks, evidence)
  const latestInstruction = role === 'supervise' && currentUser?.kind === 'user' && !recent.some(e => e.id === currentUser.id)
    ? [{ id: currentUser.id, text: currentUser.text.slice(0, 1200) }]
    : []
  const out = await call({ ...input, evidence: [...context, ...latestInstruction, ...recent] }, signal)
  if (signal.aborted) return
  if (!out.ok) {
    await recordFailure(role, out.problem)
    throw Error(out.detail || out.problem)
  }
  // Intent and plan previews may address a new draft; do not modify the current task in that case.
  if ((current().task?.id ?? 'session') !== scope) return
  const report: Report = {
    id: crypto.randomUUID(),
    role,
    goal,
    at: Date.now(),
    ...reportModelFields(out),
    ...(role === 'review' && MODEL_IDENTITY.test(goal) ? { identityReviewRequired: true as const } : {}),
    stageId: stage?.id,
    engine: items.findLast(i => i.kind === 'user')?.engine,
    entries: out.entries,
    usage: out.usage,
  }
  await write(r => {
    if ((r.task?.id ?? 'session') !== scope) return r
    const stage =
      role === 'review' && r.task?.spec.goal === goal
        ? r.task.stages.find(s => s.state === 'awaiting_verification')
        : undefined
    const refs = out.entries
      .filter(e => e.origin === 'model')
      .flatMap(e => e.evidenceIds)
      .filter(id => stage?.evidence.includes(id))
    const adverse = out.entries.some(e => ['risk', 'failure', 'pending'].includes(e.kind))
    let task =
      r.task && stage && refs.length && !adverse && report.callId
        ? transition(
            r.task,
            {
              type: 'reviewReceipt',
              stageId: stage.id,
              model: report.reportedModel ?? null,
              callId: report.callId,
              reportId: report.id,
              evidence: [...new Set(refs)],
            },
            report.at,
          )
        : r.task
    if (
      task &&
      task.mode === 'automatic' &&
      !report.identityReviewRequired &&
      task.state === 'awaiting_verification' &&
      task.revision === initialTask?.revision &&
      stage?.id &&
      stage.id === initialStage?.id &&
      stage.turnId === initialStage.turnId &&
      stage.attempt === initialStage.attempt &&
      task.stages.find(s => s.id === stage.id)?.review?.reportId === report.id
    ) {
      const verified = acceptedReceipts(checks, out.entries)
      if (verified.length) task = transition(task, { type: 'verify', stageId: stage.id, evidence: verified }, report.at)
    }
    return store({ ...r, task }, report, true)
  })
  if (role !== 'supervise' || !active()) return
  const risks = [...rules, ...out.entries].filter(e => e.kind === 'risk' && e.confidence >= 0.9
    && e.finding?.category !== 'unexpected_write'
    && !(e.origin === 'model' && ['defensive_report', 'redundant_code', 'temporary_files', 'code_simplicity']
      .includes(e.finding?.category ?? '')))
  const signature = escalationKey(risks)
  if (!signature) return
  let reserved = false
  await write(r => {
    const at = Date.now()
    if (!canEscalate(r, scope, signature, at)) return r
    reserved = true
    const attempts = r.supervisorGuard?.taskId === scope ? r.supervisorGuard.attempts : 0
    return {
      ...r,
      supervisorGuard: { taskId: scope, attempts: attempts + 1, lastAt: at },
      reports: r.reports.map(p =>
        p.id === report.id
          ? { ...p, correction: { taskId: scope, signature, paused: false, action: 'escalate' as const } }
          : p,
      ),
    }
  })
  if (!reserved || !active() || current().task?.budget != null) return
  const citations = new Set(risks.flatMap(e => e.evidenceIds))
  const packet = items
    .slice(-256)
    .filter(i => citations.has(i.id))
    .flatMap(i => publicEvidence(i, writes) ?? [])
    .slice(-18) as AoskModelRequest['evidence']
  const handoffIds = new Map<string, string[]>()
  for (const [i, finding] of risks.slice(0, 4).entries()) {
    const entryId = 'aosk-dispute-' + i
    if (!packet.some(e => e.id === entryId)) {
      packet.push({ id: entryId, text: finding.text })
      handoffIds.set(entryId, finding.evidenceIds)
    }
  }
  const judged = await call({ ...input, role: 'judge', evidence: packet }, signal)
  if (!active()) return
  if (!judged.ok) {
    await recordFailure('judge', judged.problem)
    throw Error(judged.detail || judged.problem)
  }
  await write(r => {
    const confirms = judged.entries.some(
      e =>
        e.kind === 'risk' &&
        e.confidence >= 0.9 &&
        e.evidenceIds.some(id => citations.has(id) && packet.some(p => p.id === id)),
    )
    const task = r.task
    const paused =
      !!task && task.id === scope && task.spec.goal === goal && confirms && ['ready', 'running'].includes(task.state)
    const next = paused ? transition(task!, { type: 'pause' }, Date.now()) : task
    return store(
      { ...r, task: next },
      {
        id: crypto.randomUUID(),
        role: 'judge',
        goal,
        at: Date.now(),
        ...reportModelFields(judged),
        usage: judged.usage,
        entries: judged.entries.map(e => ({
          ...e,
          evidenceIds: [...new Set(e.evidenceIds.flatMap(id => handoffIds.get(id) ?? [id]))],
        })),
        correction: { taskId: scope, signature, paused, action: paused ? 'pause' : 'report' },
      },
    )
  })
}
