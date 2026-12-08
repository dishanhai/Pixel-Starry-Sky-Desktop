import { createHash } from 'node:crypto'
import type { Item, SessionSnapshot } from '@pixelsky/protocol'
import type { AoskCallReceipt, AoskSupervisionPolicy } from '../../../shared/types/aosk-storage'
import type { AoskEvidence, AoskModelCheckpoint, AoskModelRequest, AoskModelResult } from '../../../shared/types/ai'
import { incidentLevel } from '../../../shared/aosk/assessment/incidents'
import { redactTaskText } from '../ai/aosk'
import type { AoskStore } from './store'

type PublicMessage = Extract<Item, { kind: 'aosk' }>
type PublicCommand = Extract<Item, { kind: 'command' }>
const modelRoles = ['supervise', 'judge', 'review', 'distill'] as const
const lastUser = (snapshot: SessionSnapshot | null) => snapshot?.items.findLast(item => item.kind === 'user' && item.mode !== 'guidance')?.id
const hash = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 32)
const nativeReference = (id: string) => id !== 'goal' && !id.startsWith('aosk-plan-')
  && !id.startsWith('aosk-dispute-') && !id.startsWith('aosk-context-')

function supersededCheck(ids: ReadonlySet<string>, items: readonly Item[]): boolean {
  const failures = items.filter((item): item is PublicCommand => item.kind === 'command' && ids.has(item.id)
    && item.status === 'failed' && item.exitCode !== null && item.exitCode !== 0)
  return failures.length > 0 && failures.every(failed =>
    items.slice(items.indexOf(failed) + 1).some(item => item.kind === 'command' && item.status === 'completed'
      && item.exitCode === 0 && item.command === failed.command && !!item.cwd && item.cwd === failed.cwd))
}

export function supervisionMessages(req: AoskModelRequest, result: AoskModelResult, userItemId: string | undefined, at: number,
  interactive = false, threshold: AoskSupervisionPolicy['minimumLevel'] = 2): PublicMessage[] {
  const role = modelRoles.find(value => value === req.role)
  if (!role || !result.ok) return []
  const existing = new Set(req.evidence.map(row => row.text.trim().replace(/\s+/g, ' ')))
  const entries = result.entries.filter(entry => entry.origin === 'model' && entry.confidence >= 0.75
    && entry.evidenceIds.some(nativeReference)
    && !existing.has(entry.text.trim().replace(/\s+/g, ' '))
    && (interactive || entry.kind === 'failure' || entry.kind === 'decision'
      || (role === 'distill' && (entry.kind === 'progress' || entry.kind === 'pending') && !!entry.assessment)
      || incidentLevel(entry) >= threshold))
    .sort((a, b) => incidentLevel(b) - incidentLevel(a))
  const messages = new Map<string, PublicMessage>()
  for (const entry of entries) {
    const risk = incidentLevel(entry)
    const level = risk === 3 ? 3 : risk === 2 || role !== 'distill' ? 2 : 1
    const evidenceIds = [...new Set(entry.evidenceIds.filter(nativeReference))]
    const identity = entry.observationId ? [entry.observationId, entry.assessment?.category ?? entry.finding?.category]
      : [entry.text, [...evidenceIds].sort()]
    const id = 'aosk-' + hash(JSON.stringify([userItemId, role, level, ...identity]))
    if (!messages.has(id)) messages.set(id, {
      kind: 'aosk', id, at, role, level, requestId: req.requestId, userItemId, model: result.reportedModel ?? undefined,
      evidenceIds, text: entry.text, title: entry.assessment?.title, needsCorrection: entry.assessment?.needsCorrection,
      recommendation: entry.assessment?.nextAction || entry.finding?.recommendation,
    })
  }
  return [...messages.values()]
}

export class ModelSupervision {
  private readonly running = new Map<string, { id: string; controller: AbortController }>()
  constructor(
    private readonly store: Pick<AoskStore, 'calls' | 'saveCall' | 'policy' | 'callLedger'>,
    private readonly snapshot: (id: string) => SessionSnapshot | null,
    private readonly assess: (req: AoskModelRequest, signal?: AbortSignal,
      progress?: (checkpoint: AoskModelCheckpoint) => Promise<void>) => Promise<AoskModelResult>,
    private readonly publish: (id: string, item: PublicMessage) => Promise<boolean>,
    private readonly context?: (snapshot: SessionSnapshot) => Promise<AoskEvidence[]>,
  ) {}

  cancel(id: string, requestId: string): void {
    const running = this.running.get(id)
    if (running?.id === requestId) running.controller.abort()
  }

  close(): void {
    for (const active of this.running.values()) active.controller.abort()
  }

  async calls(id: string): Promise<AoskCallReceipt[]> {
    return (await this.store.calls(id)).map(row =>
      row.status === 'running' && this.running.get(id)?.id !== row.id ? { ...row, status: 'unknown' } : row)
  }

  async run(id: string, request: AoskModelRequest, signal?: AbortSignal, interactive = false): Promise<AoskModelResult> {
    const snapshot = this.snapshot(id)
    if (!snapshot || snapshot.record.id !== id)
      return { ok: false, problem: 'failed', detail: 'AOSK session unavailable', submission: 'not_submitted' }
    if (this.running.has(id))
      return { ok: false, problem: 'rateLimit', detail: 'An AOSK request is already running in this session', submission: 'not_submitted' }
    const triggered = Date.now()
    const controller = new AbortController()
    this.running.set(id, { id: request.requestId, controller })
    const abort = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal
    const userItemId = lastUser(snapshot)
    try {
      const policy = await this.store.policy(id)
      if (policy.tokenBudget !== null) {
        const ledger = await this.store.callLedger(id)
        if (ledger.unconfirmed || ledger.knownTokens >= policy.tokenBudget)
          return { ok: false, problem: 'balance', detail: 'AOSK supervision token budget reached or usage unconfirmed', submission: 'not_submitted' }
      }
      if (abort.aborted) return { ok: false, problem: 'cancelled', detail: '', submission: 'not_submitted' }
      const effort = request.source === 'codex' ? policy.effort ?? request.effort : undefined
      const receipt: AoskCallReceipt = {
        id: request.requestId, role: request.role, source: request.source, requestedModel: request.model,
        requestedEffort: effort, startedAt: Date.now(), status: 'running', userItemId,
        timeline: { triggered },
      }
      await this.store.saveCall(id, receipt)
      const progress = async (checkpoint: AoskModelCheckpoint) => {
        if (receipt.checkpoint === checkpoint) return
        receipt.checkpoint = checkpoint
        receipt.timeline = { ...receipt.timeline, [checkpoint]: Date.now() }
        await this.store.saveCall(id, receipt)
      }
      let outcome: AoskModelResult
      let prepared = request
      try {
        if (this.context && modelRoles.some(role => role === request.role) && request.purpose !== 'change-review') {
          await progress('building_context')
          let remaining = 32_000 - request.evidence.reduce((total, row) => total + row.text.length, 0)
          const ids = new Set(request.evidence.map(row => row.id))
          const extra: AoskEvidence[] = []
          for (const row of await this.context(snapshot)) {
            if (request.evidence.length + extra.length >= 64) break
            if (ids.has(row.id) || row.text.length > remaining) continue
            ids.add(row.id)
            remaining -= row.text.length
            extra.push(row)
          }
          prepared = { ...request, evidence: [...request.evidence, ...extra] }
        }
        outcome = await this.assess({ ...prepared, effort }, abort, progress)
      } catch (error) {
        outcome = { ok: false, problem: abort.aborted ? 'cancelled' : 'failed', detail: redactTaskText(String(error)).slice(0, 1200) }
      }
      const settledAt = Date.now()
      receipt.timeline = { ...receipt.timeline, settled: settledAt }
      if (!outcome.ok) {
        await this.store.saveCall(id, { ...receipt, settledAt, status: outcome.problem === 'cancelled' ? 'cancelled' : 'failed',
          problem: outcome.problem, failureStage: outcome.stage, publicResponse: outcome.publicResponse,
          detail: redactTaskText(outcome.detail).slice(0, 1200) })
        return outcome
      }
      const ended: AoskCallReceipt = {
        ...receipt, settledAt, status: 'succeeded', reportedModel: outcome.reportedModel, usage: outcome.usage,
        publicResponse: outcome.publicResponse,
      }
      let staleFinding = false
      if (request.role === 'supervise' && !request.purpose && !interactive) {
        const currentTurn = snapshot.items.slice(snapshot.items.findLastIndex(item => item.id === userItemId) + 1)
        const supplied = new Set(request.evidence.map(row => row.id))
        const observations = new Set(currentTurn.filter(item => supplied.has(item.id)
          && (item.kind === 'assistant' || item.kind === 'file_change' || item.kind === 'command'
            || item.kind === 'tool' || item.kind === 'notice' || item.kind === 'turn_stats')
          && (!('status' in item) || item.status !== 'running')).map(item => item.id))
        const latest = this.snapshot(id)
        outcome = { ...outcome, entries: outcome.entries.filter(entry => {
          if (entry.origin === 'record') return true
          if (!entry.observationId || !observations.has(entry.observationId)) return false
          const stale = !latest || lastUser(latest) !== userItemId
            || supersededCheck(new Set([entry.observationId]), latest.items)
          staleFinding ||= stale
          return !stale
        }) }
      }
      const messages = supervisionMessages(prepared, outcome, userItemId, settledAt, interactive, policy.minimumLevel)
      ended.delivery = messages.length ? 'already_published' : staleFinding ? 'scope_changed' : 'no_material_finding'
      const published: string[] = []
      for (const message of messages) {
        const current = this.snapshot(id)
        if (!current || abort.aborted || userItemId !== lastUser(current)) {
          if (ended.delivery !== 'failed') ended.delivery = 'scope_changed'
          break
        }
        if (current.items.some(item => item.id === message.id)) continue
        if (!interactive && request.role !== 'supervise' && message.level !== 3
          && supersededCheck(new Set(message.evidenceIds), current.items)) {
          if (ended.delivery !== 'failed') ended.delivery = 'scope_changed'
          continue
        }
        try {
          if (await this.publish(id, message)) published.push(message.id)
          else if (!this.snapshot(id)?.items.some(item => item.id === message.id) && ended.delivery !== 'failed')
            ended.delivery = 'scope_changed'
        } catch (error) {
          ended.delivery = 'failed'
          ended.detail = redactTaskText(String(error)).slice(0, 1200)
        }
      }
      if (published.length) {
        if (ended.delivery === 'already_published') ended.delivery = 'published'
        ended.messageId = published[0]
        ended.messageIds = published
        ended.timeline = { ...ended.timeline, published: Date.now() }
      }
      await this.store.saveCall(id, ended)
      return outcome
    } finally {
      this.running.delete(id)
    }
  }
}
