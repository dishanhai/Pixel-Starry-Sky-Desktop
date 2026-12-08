import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { AoskStore, TRACE_LIMIT } from './store'
import { createTask, transition, isTask } from '../../../shared/aosk'
import type { SessionSnapshot } from '@pixelsky/protocol'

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
  expect(await store.archive('session')).toEqual([{ name: 'trace-window', data: batch.slice(0, 10) }])
})
