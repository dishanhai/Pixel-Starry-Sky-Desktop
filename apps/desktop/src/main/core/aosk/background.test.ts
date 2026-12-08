import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, it, expect, vi } from 'vitest'
import type { AoskModelRequest, AoskModelResult } from '../../../shared/types/ai'
import { emptyRecord, readRecord } from '../../../shared/aosk/assessment/record'
import { createTask, transition } from '../../../shared/aosk'
import { AoskStore } from './store'
import { BackgroundSupervision, type ObserverSnapshot } from './background'

const clean: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const f of clean.splice(0).reverse()) await f()
})
const success = (req: AoskModelRequest): AoskModelResult => ({
  ok: true,
  version: 1,
  model: 'test-model',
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
  const route = { source: 'codex' as const, model: '', groups: [], providerId: null }
  const snap: ObserverSnapshot = {
    record: { id },
    turnId: null,
    pending: [],
    items: [
      { kind: 'user', id: 'u', text: 'Output exactly `yes`', createdAt: 1 },
      { kind: 'assistant', id: 'a', text: 'yes', status: 'completed' },
    ],
  }
  await store.save(
    id,
    {
      ...emptyRecord(),
      supervise: true,
      distill: true,
      backgroundRoutes: { language: 'en', account: null, models: { review: route, supervise: route, distill: route } },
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
  return { observer, store, load, id, attached, call, settled, errors }
}
it('switches from foreground to background, shares one owner, drains both roles, and never replays consumed evidence', async () => {
  const f = await fixture()
  f.observer.mark(f.id)
  await f.observer.runReady()
  expect(f.call).not.toHaveBeenCalled()
  f.attached.clear()
  for (let i = 0; i < 20; i++) f.observer.mark(f.id)
  await f.observer.runReady()
  expect(f.errors).toEqual([])
  expect((await f.load()).r.reports).toHaveLength(2)
  expect((await f.load()).r.backgroundClaim).toBeUndefined()
  expect(f.call.mock.calls.map(([r]) => r.role)).toEqual(['supervise', 'distill'])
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
  expect(f.call.mock.calls.map(([r]) => r.role)).toEqual(['review'])
  f.observer.mark(f.id)
  await f.observer.runReady()
  expect(f.call).toHaveBeenCalledTimes(1)
})
it('retains concurrent edits across a stale CAS and records the interrupted reservation without asking the model twice', async () => {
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
  await f.store.save(f.id, { ...concurrent.r, stageTimeout: 5 }, concurrent.rev)
  finish(success(f.call.mock.calls[0][0]))
  await running
  await f.observer.runReady()
  const { r } = await f.load()
  expect(r.stageTimeout).toBe(5)
  expect(r.backgroundClaim).toBeUndefined()
  expect(r.reports.at(-1)?.entries[0].kind).toBe('pending')
  expect(f.call).toHaveBeenCalledTimes(1)
})
