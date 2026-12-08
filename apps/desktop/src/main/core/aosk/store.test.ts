import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AoskStore, TRACE_LIMIT } from './store'
import { ModelSupervision } from './model-supervision'
import { createTask, transition, isTask } from '../../../shared/aosk'
import type { SessionSnapshot } from '@pixelsky/protocol'
import type { AoskCallReceipt } from '../../../shared/types/aosk-storage'

let dir: string
let store: AoskStore
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'aosk-store-'))
  await mkdir(join(dir, 'session'))
  store = new AoskStore(dir)
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

it('loads clicked acknowledgements during navigation and after restart without changing task state', async () => {
  await mkdir(join(dir, 'another'))
  const state = { task: null, reports: [{ id: 'r' }] }
  const revision = await store.save('session', state, 0)
  const click = store.acknowledge('session', 'write-alert')
  const revisit = store.acknowledgements('session')
  expect(await revisit).toEqual(['write-alert'])
  await click
  const reopened = new AoskStore(dir)
  expect(await reopened.acknowledgements('session')).toEqual(['write-alert'])
  expect(await reopened.acknowledgements('another')).toEqual([])
  expect(await reopened.load('session')).toMatchObject({ revision, data: state })
})

it('rejects the second writer at the same revision and recovers the winning record after restart', async () => {
  const result = await Promise.allSettled(['first', 'second'].map(text => store.save('session', { text }, 0)))
  expect(result.map(r => r.status)).toEqual(['fulfilled', 'rejected'])
  expect(await new AoskStore(dir).load('session')).toMatchObject({ revision: 1, data: { text: 'first' } })
  await expect(store.current('session', 0, async () => true)).rejects.toThrow('REVISION_CONFLICT')
})
it('closes a persisted but never submitted dispatch after restart and fences a late send at the old revision', async () => {
  const t = createTask({ id: 't', sessionId: 'session', goal: 'inspect', now: 1 })
  const stageId = t.stages[0].id
  const task = transition(t, { type: 'dispatch', stageId }, 2)
  const rev = await store.save('session', { version: 1, task, activeDispatch: { id: 'client', stageId } }, 0)
  const restarted = new AoskStore(dir)
  const snapshot = {
    record: { id: 'session' },
    state: 'idle',
    turnId: null,
    items: [],
    queue: [],
    pending: [],
    tasks: [],
    subagents: [],
  } as unknown as SessionSnapshot
  const abandon = (snap: SessionSnapshot) => restarted.abandon('session', 't', 'client', rev, async () => snap)
  await expect(abandon({ ...snapshot, background: 1 })).rejects.toThrow('AOSK_NATIVE_ACTIVITY')
  await expect(
    abandon({ ...snapshot, items: [{ kind: 'user', id: 'client', turnId: 'turn', text: 'x', createdAt: 1 }] }),
  ).rejects.toThrow('AOSK_NATIVE_ACTIVITY')
  await expect(
    abandon({
      ...snapshot,
      items: [{ kind: 'user', id: 'client-retry-123', turnId: 'turn', text: 'x', createdAt: 1 }],
    }),
  ).rejects.toThrow('AOSK_NATIVE_ACTIVITY')
  await expect(restarted.abandon('session', 't', 'other', rev, async () => snapshot)).rejects.toThrow('INTENT_CHANGED')
  const closing = abandon(snapshot)
  let sent = false
  const lateSend = restarted.current('session', rev, async () => {
    sent = true
  })
  const results = await Promise.allSettled([closing, lateSend])
  expect(results.map(r => r.status)).toEqual(['fulfilled', 'rejected'])
  expect(sent).toBe(false)
  const record = (await restarted.load('session'))?.data as { task: typeof t; activeDispatch: unknown }
  expect(record.activeDispatch).toBeNull()
  expect(isTask(record.task)).toBe(true)
  expect(record.task.state).toBe('cancelled')
  expect(record.task.stages[0].state).toBe('unconfirmed')
  expect(record.task.events.at(-1)?.type).toBe('abandon')
})
it('rejects an invalid path, an oversized record and corruption without overwriting data', async () => {
  await expect(store.load('../session')).rejects.toThrow()
  expect(() => store.save('session', { text: 'a'.repeat(4200000) }, 0)).toThrow()
  await writeFile(join(dir, 'session', 'aosk.json'), '{')
  await expect(store.save('session', { text: 'test' }, 0)).rejects.toThrow()
  expect(await readFile(join(dir, 'session', 'aosk.json'), 'utf8')).toBe('{')
})
it('redacts credentials before persistence and retains bounded trace references in order', async () => {
  await store.save('session', { text: 'API_KEY=synthetic-fixture-key' }, 0)
  expect(JSON.stringify(await store.load('session'))).not.toContain('synthetic-fixture-key')
  const batch = Array.from({ length: TRACE_LIMIT + 10 }, (_, i) => ({
    at: i,
    type: 'test',
    ref: String(i),
    detail: '',
  }))
  await store.append('session', batch)
  expect(await new AoskStore(dir).trace('session')).toEqual(batch.slice(10))
  const file = join(dir, 'export.json')
  await store.export('session', file)
  const exported = JSON.parse(await readFile(file, 'utf8'))
  expect(exported.trace).toEqual(batch.slice(10))
  expect(exported.archive).toEqual([{ name: 'trace-window', data: batch.slice(0, 10) }])
})

it('streams a complete valid export beyond the old 48 MiB aggregate limit', async () => {
  await store.save('session', { task: null }, 0)
  const data = 'x'.repeat(4 * 1024 * 1024)
  for (let i = 10; i < 23; i++)
    await writeFile(join(dir, 'session', 'aosk-events-' + i + '.json'), JSON.stringify({ i, data }))
  const target = join(dir, 'export.json')
  await store.export('session', target)
  const text = await readFile(target, 'utf8')
  expect(text.length).toBeGreaterThan(48 * 1024 * 1024)
  const result = JSON.parse(text)
  expect(result.schemaVersion).toBe(1)
  expect(result.record.data).toEqual({ task: null })
  expect(result.archive.map((row: { data: { i: number; data: string } }) => [row.data.i, row.data.data.length]))
    .toEqual(Array.from({ length: 13 }, (_, i) => [i + 10, data.length]))
}, 30_000)

it('keeps the existing export if a shard fails and leaves no partial temporary file', async () => {
  await store.save('session', { task: null }, 0)
  await writeFile(join(dir, 'session', 'aosk-events-broken.json'), '{')
  const target = join(dir, 'export.json')
  await writeFile(target, 'original')
  await expect(store.export('session', target)).rejects.toBeInstanceOf(SyntaxError)
  expect(await readFile(target, 'utf8')).toBe('original')
  expect(await readdir(dir)).toEqual(expect.arrayContaining(['export.json', 'session']))
  expect((await readdir(dir)).filter(name => name.endsWith('.tmp'))).toEqual([])
})

it('preserves unknown usage across the archive boundary and recomputes legacy ledgers', async () => {
  const old: AoskCallReceipt = { id: 'unknown', role: 'supervise', source: 'codex', requestedModel: 'fixture',
    status: 'succeeded', usage: null, startedAt: 1 }
  await store.saveCall('session', old)
  const file = join(dir, 'session', 'aosk-calls.json')
  const fresh: AoskCallReceipt = { ...old, id: 'known', usage: { input: 2, output: 1, cacheRead: 3, cacheWrite: 1 } }
  const rows = [old, ...Array.from({ length: 127 }, (_, index) => ({ ...fresh, id: 'known-' + index, startedAt: index + 2 }))]
  await writeFile(file, JSON.stringify({ rows, archivedTokens: 0 }))
  expect(await store.callLedger('session')).toEqual({ knownTokens: 127 * 7, unconfirmed: 1 })
  await store.saveCall('session', fresh)
  const reopened = new AoskStore(dir)
  expect(await reopened.callLedger('session')).toEqual({ knownTokens: 128 * 7, unconfirmed: 1 })
  const next = JSON.parse(await readFile(file, 'utf8'))
  delete next.archivedUnconfirmed
  await writeFile(file, JSON.stringify(next))
  expect(await reopened.callLedger('session')).toEqual({ knownTokens: 128 * 7, unconfirmed: 1 })
  await reopened.saveCall('session', { ...fresh, status: 'succeeded' })
  expect(await reopened.callLedger('session')).toEqual({ knownTokens: 128 * 7, unconfirmed: 1 })
  await reopened.setPolicy('session', { ...await reopened.policy('session'), tokenBudget: 10_000 })
  const request = vi.fn()
  const supervisor = new ModelSupervision(reopened, () => ({ record: { id: 'session' }, items: [] }) as unknown as SessionSnapshot,
    request, async () => false)
  expect(await supervisor.run('session', { role: 'supervise', requestId: 'replay', language: 'en', source: 'codex',
    model: 'fixture', groups: [], providerId: null, goal: 'Do not bill when usage is unknown', evidence: [] }))
    .toMatchObject({ ok: false, problem: 'balance', submission: 'not_submitted' })
  expect(request).not.toHaveBeenCalled()
})
