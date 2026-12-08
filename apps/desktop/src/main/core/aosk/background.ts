import { createHash, randomUUID } from 'node:crypto'
import type { SessionSnapshot } from '@pixelsky/protocol'
import type { AoskModelRequest, AoskModelResult } from '../../../shared/types/ai'
import { backgroundModel, readRecord, type MonitorRecord, type Report } from '../../../shared/aosk/assessment/record'
import { hasDistillTrigger, hasReviewTrigger, recentEvidence } from '../../../shared/aosk/assessment/evidence'
import { supervisedAssessment } from '../../../shared/aosk/assessment/supervision'
import { exactChecks } from '../../../shared/aosk/assessment/acceptance'
import type { AoskStore } from './store'
import { WorkspaceScopeResolver } from './path-scope'
import { DEFAULT_SUPERVISION_POLICY, type AoskSupervisionPolicy } from '../../../shared/types/aosk-storage'

export type ObserverSnapshot = Pick<SessionSnapshot, 'items' | 'turnId' | 'pending'> & {
  record: Pick<SessionSnapshot['record'], 'id'> & Partial<Pick<SessionSnapshot['record'], 'cwd' | 'extraDirs' | 'projectId'>>
}
type Assess = (input: AoskModelRequest, signal: AbortSignal, sessionId: string) => Promise<AoskModelResult>
interface Deps {
  store: Pick<AoskStore, 'load' | 'save'>
  snapshot: (id: string) => ObserverSnapshot | null
  scopeFor?: (record: ObserverSnapshot['record']) => Promise<WorkspaceScopeResolver>
  policy?: (sessionId: string) => Promise<AoskSupervisionPolicy>
  attached: (id: string) => boolean
  account: () => string | null
  assess: Assess
  error: (e: unknown) => void
  onSettled?: (id: string) => void
}

type AutomaticRole = 'supervise' | 'distill'
const roles: AutomaticRole[] = ['supervise', 'distill']
const MAX_ATTEMPTS = 3

/** Scope failures to the exact batch. A fresh receipt can restart a paused role. */
function attempts(record: MonitorRecord, role: AutomaticRole, last: string, hasRoute: boolean) {
  let failed = 0
  let at = 0
  for (let i = record.reports.length - 1; i >= 0; i--) {
    const report = record.reports[i]
    if (report.role !== role || report.model === 'L0') continue
    if (hasRoute && report.issue === 'route_unavailable') continue
    if (!at) at = report.at
    if (!report.entries.some(entry => entry.kind === 'failure' && entry.origin === 'record'
      && entry.evidenceIds.includes(last))) break
    if (report.issue === 'route_unavailable') return { failed: MAX_ATTEMPTS, at }
    failed++
  }
  return { failed, at }
}

/** The host owns automatic assessment while the window is open and after it leaves. */
export class BackgroundSupervision {
  private dirty = new Set<string>()
  private active = new Map<string, AbortController>()
  private jobs = new Set<Promise<void>>()
  private timer?: NodeJS.Timeout
  private closed = false
  constructor(
    private readonly deps: Deps,
    private readonly interval = 5000,
  ) {}

  mark(id: string) {
    if (this.closed) return
    this.dirty.add(id)
    this.schedule()
  }
  invalidate(id: string) {
    this.active.get(id)?.abort()
    this.dirty.delete(id)
  }
  private schedule() {
    if (this.timer || this.closed || !this.dirty.size || this.active.size >= 2) return
    this.timer = setTimeout(() => void this.runReady(), this.interval)
    this.timer.unref()
  }
  async runReady() {
    clearTimeout(this.timer)
    this.timer = undefined
    if (this.closed) return
    const started: Promise<void>[] = []
    for (const id of this.dirty) {
      if (this.active.size >= 2) break
      if (this.active.has(id)) continue
      this.dirty.delete(id)
      const controller = new AbortController()
      this.active.set(id, controller)
      const job = this.process(id, controller.signal)
        .catch(e => {
          if (!controller.signal.aborted) this.deps.error(e)
        })
        .finally(() => {
          this.jobs.delete(job)
          this.active.delete(id)
          this.schedule()
        })
      this.jobs.add(job)
      started.push(job)
    }
    await Promise.all(started)
  }
  async close() {
    this.closed = true
    clearTimeout(this.timer)
    for (const job of this.active.values()) job.abort()
    this.dirty.clear()
    await Promise.all(this.jobs)
  }
  private async process(id: string, signal: AbortSignal) {
    const { store } = this.deps
    let saved = await store.load(id)
    const initial = saved && readRecord(saved.data, id)
    if (
      !initial ||
      !saved ||
      signal.aborted ||
      (!initial.supervise && !initial.distill && initial.task?.mode !== 'automatic')
    )
      return
    let record: MonitorRecord = initial
    const snap = this.deps.snapshot(id)
    if (!snap || snap.record.id !== id) return
    const user = snap.items.findLast(i => i.kind === 'user' && i.mode !== 'guidance')
    const goal = record.task?.spec.goal ?? (user?.kind === 'user' ? user.text : null)
    if (!goal) return
    // A durable cursor records that a provider request may have been submitted. Never replay it on restart.
    if (record.backgroundClaim) {
      const c = record.backgroundClaim
      const recovered = {
        ...record,
        backgroundClaim: undefined,
        seen: { ...record.seen, [c.role]: c.last },
        reports: [
          ...record.reports,
          {
            id: randomUUID(),
            role: c.role,
            goal: c.goal,
            at: Date.now(),
            model: 'AOSK',
            usage: null,
            entries: [
              {
                kind: 'pending',
                origin: 'record',
                confidence: 1,
                text:
                  record.backgroundRoutes?.language === 'en'
                    ? 'The background assessment was interrupted. Its outcome is unknown.'
                    : '后台监理中断，模型结果待核对。',
                evidenceIds: [c.last],
              },
            ],
          } as Report,
        ].slice(-128),
      }
      const revision = await store.save(id, recovered, saved.revision)
      saved = { ...saved, revision }
      record = recovered
    }
    const config = record.backgroundRoutes
    const auth = backgroundModel(config)
    const policy = await this.deps.policy?.(id) ?? DEFAULT_SUPERVISION_POLICY
    const changedTurn = () => this.deps.snapshot(id)?.items.findLast(item => item.kind === 'user' && item.mode !== 'guidance')?.id !== user?.id
    const latest = (role: AutomaticRole) => record.reports.findLast(row => row.role === role && row.model !== 'L0')?.at ?? 0
    const order = [...roles].sort((a, b) => latest(a) - latest(b))
    for (const role of ['review' as const, ...order]) {
      if (signal.aborted) return
      if (changedTurn()) {
        this.mark(id)
        return
      }
      const review = role === 'review'
      const task = record.task
      const stage =
        review &&
        task?.mode === 'automatic' &&
        task.state === 'awaiting_verification' &&
        task.budget == null &&
        !snap.turnId &&
        !snap.pending.length
          ? task.stages.find(s => s.state === 'awaiting_verification')
          : undefined
      const key = stage && task ? JSON.stringify([task.id, task.revision, stage.id, stage.turnId, stage.attempt]) : null
      const reviewRetry = key && record.autoReviewRetry?.key === key ? record.autoReviewRetry : undefined
      if (
        review
          ? !stage ||
            !auth ||
            key === record.autoReviewKey ||
            (reviewRetry?.attempts ?? 0) >= MAX_ATTEMPTS ||
            !exactChecks(stage, snap.items).length
          : !record[role] || (role === 'distill' && task?.budget != null)
      )
        continue
      if (reviewRetry && Date.now() < reviewRetry.nextAt) {
        this.mark(id)
        continue
      }
      let after = review ? undefined : record.seen[role]
      let candidates = recentEvidence(snap, after)
      if (!candidates.length) continue
      if (!review) {
        let retry = attempts(record, role, candidates.at(-1)!.id, !!auth)
        while (retry.failed >= MAX_ATTEMPTS || (role === 'distill' && !hasDistillTrigger(snap.items, candidates))) {
          after = candidates.at(-1)!.id
          candidates = recentEvidence(snap, after)
          if (!candidates.length) break
          retry = attempts(record, role, candidates.at(-1)!.id, !!auth)
        }
        if (!candidates.length) continue
        const delay = policy.interval * Math.max(1, 2 ** (retry.failed - 1))
        if (retry.at && Date.now() < retry.at + delay) {
          this.mark(id)
          continue
        }
      }
      const resolution = await this.deps.scopeFor?.(snap.record) ?? new WorkspaceScopeResolver(snap.record)
      if (signal.aborted) return
      const observations = resolution.observe(snap.items, new Set(candidates.map(row => row.id)))
      const rows = recentEvidence(snap, after, 20, observations)
      if (role === 'supervise' && snap.turnId && rows.length < 4 && !hasReviewTrigger(snap.items, rows, observations)) continue
      const last = rows.at(-1)!.id
      const claim = { id: randomUUID(), role, goal, last, at: Date.now() }
      // A reservation survives process exit. A known failure leaves the successful cursor untouched.
      const reserved: MonitorRecord = review
        ? { ...record, autoReviewKey: key! }
        : { ...record, backgroundClaim: { ...claim, role } }
      let revision: number
      try {
        revision = await store.save(id, reserved, saved.revision)
      } catch (error) {
        if (!String(error).includes('AOSK_REVISION_CONFLICT')) throw error
        this.mark(id)
        return
      }
      record = reserved
      let safeRetry = false
      const saveEdit = async (edit: (r: MonitorRecord) => MonitorRecord) => {
        if (signal.aborted) throw Error('AOSK background ownership changed')
        const next = edit(record!)
        if (next === record) return
        if (next.reports !== record.reports) {
          const known = new Set(record.reports.map(r => r.id))
          next.reports = next.reports.map(r => (known.has(r.id) || this.deps.attached(id) ? r : { ...r, delivery: 'background' }))
          if (next.reports.some(r => !known.has(r.id) && r.role === role && r.model !== 'L0')) {
            next.backgroundClaim = undefined
            if (review && safeRetry && key) {
              // Only a definite pre-submission rejection releases this durable reservation.
              // Record the report and retry time atomically, including across process restart.
              const attempts = (reviewRetry?.attempts ?? 0) + 1
              const nextAt = Date.now() + policy.interval * 2 ** (attempts - 1)
              next.autoReviewKey = undefined
              next.autoReviewRetry = { key, attempts, nextAt }
            }
          }
        }
        revision = await store.save(id, next, revision)
        record = next
      }
      const write = async (edit: (r: MonitorRecord) => MonitorRecord) => {
        try {
          await saveEdit(edit)
        } catch (error) {
          if (signal.aborted || !String(error).includes('AOSK_REVISION_CONFLICT')) throw error
          const latest = await store.load(id)
          const current = latest && readRecord(latest.data, id)
          // Reapply the result to an unrelated UI edit only while the same assessment still owns its scope.
          if (!latest || !current || current.task?.id !== record.task?.id || current.task?.revision !== record.task?.revision
            || current.task?.budget !== record.task?.budget || JSON.stringify(current.backgroundRoutes) !== JSON.stringify(config)
            || (review ? current.autoReviewKey !== key : !current[role] || current.backgroundClaim?.id !== record.backgroundClaim?.id))
            throw error
          record = current
          revision = latest.revision
          await saveEdit(edit)
        }
      }
      const staleTurn = new Error('AOSK turn changed before assessment')
      try {
        await supervisedAssessment({
          input: { role, goal, evidence: rows, language: config?.language ?? 'zh' },
          current: () => record!,
          scope: record.task?.id ?? 'session',
          items: snap.items,
          writes: observations,
          signal,
          write,
          rulesOnly: role === 'supervise' && record.task?.budget != null,
          routeUnavailable: !auth,
          call: async (input, abort) => {
            if (abort.aborted) return { ok: false, problem: 'cancelled', detail: '' }
            if (changedTurn()) throw staleTurn
            if (!auth || record?.task?.budget != null)
              return { ok: false, problem: 'model', detail: 'Background route unavailable' }
            if (auth.source === 'platform') {
              const email = this.deps.account()
              if (!email || createHash('sha256').update(email.toLowerCase()).digest('hex') !== config?.account)
                return { ok: false, problem: 'signedOut', detail: '' }
            }
            const result = await this.deps.assess({ ...auth, ...input, requestId: randomUUID() }, abort, id)
            safeRetry = !result.ok && result.submission === 'not_submitted'
              && (result.problem === 'rateLimit' || result.problem === 'timeout' || result.problem === 'network')
            return result
          },
        })
      } catch (e) {
        if (signal.aborted) return
        if (String(e).includes('AOSK_REVISION_CONFLICT')) {
          this.mark(id)
          return
        }
        if (e === staleTurn && review) {
          await write(r => ({ ...r, autoReviewKey: undefined }))
          this.mark(id)
        } else if (review && safeRetry) {
          if ((record.autoReviewRetry?.attempts ?? MAX_ATTEMPTS) < MAX_ATTEMPTS) this.mark(id)
        } else if (e !== staleTurn) {
          this.deps.error(e)
          if (!review && record.backgroundClaim?.id === claim.id) {
            // No terminal receipt was saved. Keep the reservation for normal unknown-outcome recovery.
            this.mark(id)
            return
          }
        }
        if (!review && attempts(record, role, last, !!auth).failed < MAX_ATTEMPTS) this.mark(id)
      }
      if (signal.aborted) return
      if (!review && record.backgroundClaim) await write(r => ({ ...r, backgroundClaim: undefined }))
      if (review && (record.task?.state === 'ready' || record.task?.state === 'completed')) this.deps.onSettled?.(id)
      saved = { ...saved, revision }
      if (!review && rows.length === 20) this.mark(id)
    }
  }
}
