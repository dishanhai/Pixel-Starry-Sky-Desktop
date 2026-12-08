import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, it, expect, vi } from 'vitest'
import type { AoskModelRequest, AoskModelResult } from '../../../shared/types/ai'
import { backgroundModel, emptyRecord, readRecord } from '../../../shared/aosk/assessment/record'
import { createTask, transition } from '../../../shared/aosk'
import { AoskStore } from './store'
import { BackgroundSupervision, type ObserverSnapshot } from './background'

const clean: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const f of clean.splice(0).reverse()) await f()
  vi.restoreAllMocks()
})
const success = (req: AoskModelRequest): AoskModelResult => ({
  ok: true,
  version: 1,
  model: 'test-model',
  reportedModel: 'test-model',
  callId: req.requestId,
  entries: [
    {
      origin: 'model',
      kind: 'decision',
      confidence: 1,
      text: 'Fixture response',
      evidenceIds: req.evidence.map(e => e.id),
    },
  ],
  usage: null,
  chargeable: false,
  groupId: null,
})
async function fixture(
  assess = (r: AoskModelRequest, _s: AbortSignal): Promise<AoskModelResult> => Promise.resolve(success(r)),
) {
  const root = await mkdtemp(join(tmpdir(), 'aosk-observe-'))
  clean.push(() => rm(root, { recursive: true, force: true }))
  const store = new AoskStore(root)
  const id = 'test'
  await mkdir(join(root, id))
  const route = { source: 'codex' as const, model: 'shared-model', groups: [], providerId: null }
  const snap: ObserverSnapshot = {
    record: { id },
    turnId: null,
    pending: [],
    items: [
      { kind: 'user', id: 'u', text: 'Output exactly `yes`', createdAt: 1, turnId: 'turn' },
      { kind: 'assistant', id: 'a', text: 'yes', status: 'completed' },
    ],
  }
  await store.save(
    id,
    {
      ...emptyRecord(),
      supervise: true,
      distill: true,
      backgroundRoutes: { language: 'en', account: null, route },
    },
    0,
  )
  const attached = new Set([id])
  const call = vi.fn(assess),
    settled = vi.fn()
  const errors: unknown[] = []
  const observer = new BackgroundSupervision(
    {
      store,
      snapshot: () => snap,
      assess: call,
      attached: k => attached.has(k),
      account: () => null,
      error: e => errors.push(e),
      onSettled: settled,
    },
    60000,
  )
  clean.push(() => observer.close())
  const load = async () => {
    const e = (await store.load(id))!
    return { r: readRecord(e.data, id)!, rev: e.revision }
  }
  return { observer, store, load, id, attached, call, settled, errors, snap }
}
it('switches from foreground to background, shares one owner, drains both roles, and never replays consumed evidence', async () => {
  const f = await fixture()
  f.observer.mark(f.id)
  for (let i = 0; i < 20; i++) f.observer.mark(f.id)
  await f.observer.runReady()
  expect(f.errors).toEqual([])
  expect((await f.load()).r.reports).toHaveLength(2)
  expect((await f.load()).r.backgroundClaim).toBeUndefined()
  expect(f.call.mock.calls.map(([r]) => [r.role, r.model])).toEqual([
    ['supervise', 'shared-model'], ['distill', 'shared-model'],
  ])
  f.attached.clear()
  f.observer.mark(f.id)
  await f.observer.runReady()
  expect(f.call).toHaveBeenCalledTimes(2)
})
it('honors actual storage CAS when an open console disables a role during an outstanding model request', async () => {
  let resolve!: (v: AoskModelResult) => void
  let onStart!: () => void
  const started = new Promise<void>(r => {
    onStart = r
  })
  const f = await fixture(
    () =>
      new Promise(r => {
        resolve = r
        onStart()
      }),
  )
  f.attached.clear()
  f.observer.mark(f.id)
  const completed = f.observer.runReady()
  await started
  const { r, rev } = await f.load()
  await f.store.save(f.id, { ...r, distill: false, supervise: false }, rev)
  f.attached.add(f.id)
  f.observer.invalidate(f.id)
  expect(f.call.mock.calls[0][1].aborted).toBe(true)
  resolve(success(f.call.mock.calls[0][0]))
  await completed
  const saved = await f.load()
  expect(saved.r.supervise).toBe(false)
  expect(saved.r.reports).toHaveLength(0)
  expect(f.call).toHaveBeenCalledTimes(1)
})
it('independently accepts a provable automatic stage while all windows show other sessions', async () => {
  const f = await fixture()
  let task = createTask({ id: 'T', sessionId: f.id, mode: 'automatic', goal: 'Output exactly `yes`', now: 1 })
  const stageId = task.stages[0].id
  task = transition(task, { type: 'dispatch', stageId, turnId: 'turn' }, 2)
  task = transition(task, { type: 'finish', stageId, turnId: 'turn', evidence: ['a'], outcome: 'completed' }, 3)
  const { r, rev } = await f.load()
  await f.store.save(f.id, { ...r, task, supervise: false, distill: false }, rev)
  f.attached.clear()
  f.observer.mark(f.id)
  await f.observer.runReady()
  expect(f.errors).toEqual([])
  expect(f.settled).toHaveBeenCalledWith(f.id)
  expect((await f.load()).r.task?.state).toBe('completed')
  expect(f.call.mock.calls.map(([r]) => [r.role, r.model])).toEqual([['review', 'shared-model']])
  f.observer.mark(f.id)
  await f.observer.runReady()
  expect(f.call).toHaveBeenCalledTimes(1)
})
it('retains unrelated edits across a stale CAS while the attached window changes during a request', async () => {
  let finish!: (v: AoskModelResult) => void, started!: () => void
  const barrier = new Promise<void>(r => {
    started = r
  })
  const f = await fixture(
    () =>
      new Promise(r => {
        finish = r
        started()
      }),
  )
  const initial = await f.load()
  await f.store.save(f.id, { ...initial.r, distill: false }, initial.rev)
  f.attached.clear()
  f.observer.mark(f.id)
  const running = f.observer.runReady()
  await barrier
  const concurrent = await f.load()
  expect(concurrent.r.seen.supervise).toBeUndefined()
  expect(concurrent.r.backgroundClaim?.role).toBe('supervise')
  f.attached.add(f.id)
  f.observer.mark(f.id)
  expect(f.call.mock.calls[0][1].aborted).toBe(false)
  await f.store.save(f.id, { ...concurrent.r, stageTimeout: 5 }, concurrent.rev)
  finish(success(f.call.mock.calls[0][0]))
  await running
  await f.observer.runReady()
  const { r } = await f.load()
  expect(r.stageTimeout).toBe(5)
  expect(r.backgroundClaim).toBeUndefined()
  expect(r.reports.at(-1)?.entries[0].kind).toBe('decision')
  expect(r.seen.supervise).toBe('a')
  expect(f.call).toHaveBeenCalledTimes(1)
})

it('keeps role cursors independent and retries a known failure with bounded backoff until fresh work arrives', async () => {
  let now = Date.now()
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  let fail = true
  const f = await fixture(async req => fail && req.role === 'distill'
    ? { ok: false, problem: 'failed', detail: 'fixture' } : success(req))
  const tick = async (ms: number) => { now += ms; f.observer.mark(f.id); await f.observer.runReady() }
  await tick(0)
  expect((await f.load()).r.seen).toEqual({ supervise: 'a' })
  expect((await f.load()).r.lastRuleCheck).toMatchObject({ evidenceCount: 2, findingCount: 0 })
  await tick(14_999)
  expect(f.call).toHaveBeenCalledTimes(2)
  await tick(1)
  expect(f.call).toHaveBeenCalledTimes(3)
  await tick(29_999)
  expect(f.call).toHaveBeenCalledTimes(3)
  await tick(1)
  expect(f.call).toHaveBeenCalledTimes(4)
  await tick(120_000)
  expect(f.call).toHaveBeenCalledTimes(4)
  fail = false
  f.snap.turnId = 'running'
  f.snap.items.push({ id: 'new-edit', kind: 'file_change', status: 'completed',
    changes: [{ kind: 'update', path: 'module.ts', diff: '', added: 1, removed: 0 }] })
  await tick(1)
  expect(f.call.mock.calls.at(-1)?.[0].role).toBe('distill')
  expect((await f.load()).r.seen.distill).toBe('new-edit')
})

it('distills completed work mid-turn and skips a new instruction with no work result', async () => {
  const f = await fixture()
  const { r, rev } = await f.load()
  await f.store.save(f.id, { ...r, supervise: false }, rev)
  f.snap.items.push({ kind: 'user', id: 'new-goal', text: 'A different task', createdAt: 2 })
  f.snap.turnId = 'active'
  f.observer.mark(f.id)
  await f.observer.runReady()
  expect(f.call).not.toHaveBeenCalled()
  f.snap.items.push({ kind: 'assistant', id: 'delivery', text: 'Completed work', status: 'completed' })
  f.observer.mark(f.id)
  await f.observer.runReady()
  expect(f.call.mock.calls.map(([req]) => req.role)).toEqual(['distill'])
  expect((await f.load()).r.seen.distill).toBe('delivery')
})

it('records missing route separately from rule checks and assesses the same evidence when a channel becomes available', async () => {
  const f = await fixture()
  const initial = await f.load()
  const bound = initial.r.backgroundRoutes
  await f.store.save(f.id, { ...initial.r, backgroundRoutes: { language: 'en', account: null, route: null } }, initial.rev)
  f.observer.mark(f.id)
  await f.observer.runReady()
  const unavailable = await f.load()
  expect(f.call).not.toHaveBeenCalled()
  expect(unavailable.r.seen).toEqual({})
  expect(unavailable.r.lastRuleCheck?.evidenceCount).toBe(2)
  expect(unavailable.r.reports.map(row => [row.role, row.issue])).toEqual([
    ['supervise', 'route_unavailable'], ['distill', 'route_unavailable'],
  ])
  f.observer.mark(f.id)
  await f.observer.runReady()
  expect((await f.load()).rev).toBe(unavailable.rev)
  await f.store.save(f.id, { ...unavailable.r, backgroundRoutes: bound }, unavailable.rev)
  f.observer.mark(f.id)
  await f.observer.runReady()
  expect((await f.load()).r.seen).toEqual({ supervise: 'a', distill: 'a' })
  expect(f.call).toHaveBeenCalledTimes(2)
})

it('records an interrupted durable claim without sending the same evidence to the provider on restart', async () => {
  const f = await fixture()
  const { r, rev } = await f.load()
  await f.store.save(f.id, { ...r, distill: false,
    backgroundClaim: { id: 'lost', role: 'supervise', goal: 'Output exactly `yes`', last: 'a' } }, rev)
  f.observer.mark(f.id)
  await f.observer.runReady()
  const recovered = (await f.load()).r
  expect(recovered.seen.supervise).toBe('a')
  expect(recovered.reports.at(-1)?.entries[0].kind).toBe('pending')
  expect(f.call).not.toHaveBeenCalled()
})

it('treats a transport exception without a provider receipt as unknown instead of charging for an automatic replay', async () => {
  const f = await fixture(async () => { throw Error('transport closed before receipt') })
  const { r, rev } = await f.load()
  await f.store.save(f.id, { ...r, distill: false }, rev)
  f.observer.mark(f.id)
  await f.observer.runReady()
  expect((await f.load()).r.backgroundClaim?.last).toBe('a')
  await f.observer.runReady()
  expect((await f.load()).r.reports.at(-1)?.entries[0].kind).toBe('pending')
  expect(f.call).toHaveBeenCalledTimes(1)
})

it('does not reuse a conflicting or explicitly cleared legacy background model', () => {
  const a = { source: 'codex' as const, model: 'a', groups: [], providerId: null }
  const b = { ...a, model: 'b' }
  const config = { language: 'en' as const, account: null }
  expect(backgroundModel({ ...config, models: { supervise: a, judge: a } })).toEqual(a)
  expect(backgroundModel({ ...config, models: { supervise: a, judge: b } })).toBeNull()
  expect(backgroundModel({ ...config, route: null, models: { supervise: a } })).toBeNull()
  expect(backgroundModel({ ...config, route: b, models: { supervise: a } })).toEqual(b)
})


it('retries a confirmed local pre-submission rejection with a backoff that survives restart', async () => {
  let now = Date.now()
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  let laneBusy = true
  const f = await fixture(async req => laneBusy
    ? { ok: false, problem: 'rateLimit', detail: 'local lane busy', submission: 'not_submitted' }
    : success(req))
  let task = createTask({ id: 'T', sessionId: f.id, mode: 'automatic', goal: 'Output exactly `yes`', now: 1 })
  const stageId = task.stages[0].id
  task = transition(task, { type: 'dispatch', stageId, turnId: 'turn' }, 2)
  task = transition(task, { type: 'finish', stageId, turnId: 'turn', evidence: ['a'], outcome: 'completed' }, 3)
  const { r, rev } = await f.load()
  await f.store.save(f.id, { ...r, task, supervise: false, distill: false }, rev)
  f.attached.clear()
  f.observer.mark(f.id)
  await f.observer.runReady()
  expect(f.call).toHaveBeenCalledTimes(1)
  const persisted = (await f.load()).r
  expect(persisted.autoReviewKey).toBeUndefined()
  expect(persisted.autoReviewRetry).toMatchObject({ attempts: 1, nextAt: now + 15_000 })
  await f.observer.close()
  const restarted = new BackgroundSupervision({ store: f.store, assess: f.call, snapshot: () => f.snap,
    attached: () => false, account: () => null, error: e => f.errors.push(e) }, 60_000)
  clean.push(() => restarted.close())
  laneBusy = false
  now += 14_999
  restarted.mark(f.id)
  await restarted.runReady()
  expect(f.call).toHaveBeenCalledTimes(1)
  now++
  await restarted.runReady()
  expect(f.call).toHaveBeenCalledTimes(2)
  expect((await f.load()).r.task?.state).toBe('completed')
  expect(f.errors).toEqual([])
})

it('does not replay an independent review whose submission outcome is unknown, even after time passes', async () => {
  let now = Date.now()
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  const f = await fixture(async () => ({ ok: false, problem: 'timeout', detail: 'no provider response; may have been charged' }))
  let task = createTask({ id: 'T', sessionId: f.id, mode: 'automatic', goal: 'Output exactly `yes`', now: 1 })
  const stageId = task.stages[0].id
  task = transition(task, { type: 'dispatch', stageId, turnId: 'turn' }, 2)
  task = transition(task, { type: 'finish', stageId, turnId: 'turn', evidence: ['a'], outcome: 'completed' }, 3)
  const { r, rev } = await f.load()
  await f.store.save(f.id, { ...r, task, supervise: false, distill: false }, rev)
  f.observer.mark(f.id)
  await f.observer.runReady()
  for (let i = 0; i < 3; i++) {
    now += 60_000
    f.observer.mark(f.id)
    await f.observer.runReady()
  }
  expect(f.call).toHaveBeenCalledTimes(1)
  expect((await f.load()).r).toMatchObject({ autoReviewKey: expect.any(String), task: { state: 'awaiting_verification' } })
  expect((await f.load()).r.autoReviewRetry).toBeUndefined()
})
