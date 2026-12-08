import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { emptySnapshot, type Item, type SessionRecord } from '@pixelsky/protocol'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AoskCorrectionReceipt } from '../../../shared/types/aosk-storage'
import { CorrectionDispatch } from './correction'
import { AoskStore } from './store'

let dir: string
let store: AoskStore
const sessionId = 'audit'
const fixId = 'aosk-fix-a'
const turnId = 'check-turn'
const user = { kind: 'user', id: 'customer', text: 'Check the required path', createdAt: 1 } satisfies Item
const fixUser = { kind: 'user', id: fixId, text: 'Run the check', createdAt: 20, mode: 'guidance', turnId,
  source: 'aosk-correction' } satisfies Item
const previous: AoskCorrectionReceipt = { id: fixId, messageId: 'finding', userItemId: user.id, at: 15, mode: 'user',
  phase: 'submitted', timeline: { authorized: 14, submitted: 15 }, expectedCommand: 'pnpm test',
  failedCheckId: 'failed-check', evidenceIds: ['failed-check'] }

const cmd = (id: string, code: number, cwd = dir): Extract<Item, { kind: 'command' }> => ({
  kind: 'command', id, cwd, command: 'pnpm test', description: null, output: 'fixture',
  status: code === 0 ? 'completed' : 'failed', exitCode: code,
})
const snapshot = (items: Item[]) => emptySnapshot({
  id: sessionId, engine: 'codex', permissionMode: 'plan', cwd: dir,
} as SessionRecord, items)
const fixture = (initial: ReturnType<typeof snapshot>) => {
  let current = initial
  const verified = vi.fn().mockResolvedValue(undefined)
  const escalated = vi.fn().mockResolvedValue(undefined)
  const prepare = vi.fn().mockResolvedValue(undefined)
  const send = vi.fn(async () => { throw Error('A restart must not resend a correction') })
  const dispatcher = new CorrectionDispatch({ store, snapshot: () => current, allowsCheck: async () => true,
    send, verified, escalated })
  return { dispatcher, verified, escalated, prepare, send, setSnapshot: (value: ReturnType<typeof snapshot>) => { current = value } }
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'aosk-recover-correction-'))
  await mkdir(join(dir, sessionId))
  store = new AoskStore(dir)
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

it('recovers submitted verification, advances through correlated receipts and never resends', async () => {
  await store.saveCorrection(sessionId, previous)
  const failed = cmd('failed-check', 1)
  const success = cmd('resolved-check', 0)
  const start = snapshot([user, failed, fixUser])
  start.turnId = turnId
  start.state = 'running'
  const f = fixture(start)
  await f.dispatcher.recover(sessionId, f.prepare)
  expect(f.prepare).toHaveBeenCalledOnce()
  await f.dispatcher.event(sessionId, { type: 'input_ack', id: fixId, state: 'consumed' })
  expect((await store.corrections(sessionId))[0]).toMatchObject({ phase: 'received', turnId })
  f.setSnapshot(snapshot([user, failed, fixUser, success]))
  await f.dispatcher.event(sessionId, { type: 'item_completed', item: success })
  const finish = { type: 'turn_completed', turnId, outcome: 'completed', error: null } as const
  // A late duplicate must not repeat the receipt or notification.
  await f.dispatcher.event(sessionId, finish)
  await f.dispatcher.event(sessionId, finish)
  expect((await store.corrections(sessionId))[0]).toMatchObject({
    phase: 'resolved', turnId, verificationIds: [success.id], outcome: 'completed',
  })
  expect(f.verified).toHaveBeenCalledOnce()
  expect(f.escalated).not.toHaveBeenCalled()
  expect(f.send).not.toHaveBeenCalled()
})

it('uses recovered native completion on the correct turn, but does not accept a later failed rerun', async () => {
  await store.saveCorrection(sessionId, { ...previous, phase: 'received', turnId })
  const good = cmd('test-passed', 0)
  const bad = cmd('test-failed', 1)
  const stats = { kind: 'turn_stats', id: 'stats', turnId, outcome: 'completed',
    usage: { models: {}, durationMs: 100 } } satisfies Item
  const f = fixture(snapshot([user, cmd('failed-check', 1), fixUser, good, bad, stats]))
  await f.dispatcher.recover(sessionId, f.prepare)
  expect((await store.corrections(sessionId))[0]).toMatchObject({
    phase: 'escalated', turnId, verificationIds: [], outcome: 'check_unverified',
  })
  expect(f.escalated).toHaveBeenCalledOnce()
  expect(f.send).not.toHaveBeenCalled()
})

it('publishes a verified result after restart if durable delivery and native turn completion agree', async () => {
  await store.saveCorrection(sessionId, { ...previous, phase: 'received', turnId })
  const good = cmd('test-passed', 0)
  const other = { ...fixUser, turnId: 'different-guidance-turn', id: 'other-guidance' }
  const stats = { kind: 'turn_stats', id: 'stats', turnId, outcome: 'completed',
    usage: { models: {}, durationMs: 100 } } satisfies Item
  const f = fixture(snapshot([user, cmd('failed-check', 1), fixUser, good, stats, other, cmd('unrelated-failed', 1)]))
  await f.dispatcher.recover(sessionId, f.prepare)
  await f.dispatcher.recover(sessionId, f.prepare)
  expect((await store.corrections(sessionId))[0]).toMatchObject({ phase: 'resolved', verificationIds: [good.id] })
  expect(f.verified).toHaveBeenCalledOnce()
  expect(f.send).not.toHaveBeenCalled()
})

it('escalates an orphaned receipt without treating an unrelated later success as verification', async () => {
  await store.saveCorrection(sessionId, previous)
  const f = fixture(snapshot([user, cmd('failed-check', 1), { ...user, id: 'later-user' }, cmd('unrelated-test', 0)]))
  await f.dispatcher.recover(sessionId, f.prepare)
  expect((await store.corrections(sessionId))[0]).toMatchObject({ phase: 'escalated', outcome: 'recovery_unconfirmed' })
  expect(f.escalated).toHaveBeenCalledOnce()
  expect(f.verified).not.toHaveBeenCalled()
  expect(f.send).not.toHaveBeenCalled()
})


it('replays a pending terminal notice, not the native check, if exit interrupts notification', async () => {
  await store.saveCorrection(sessionId, { ...previous, phase: 'resolved', outcome: 'completed', notification: 'pending',
    verificationIds: ['resolved-check'] })
  const f = fixture(snapshot([user, fixUser]))
  f.verified.mockRejectedValueOnce(Error('temporarily unavailable'))
  await expect(f.dispatcher.recover(sessionId, f.prepare)).rejects.toThrow('temporarily unavailable')
  expect((await store.corrections(sessionId))[0]).toMatchObject({ phase: 'resolved', notification: 'pending' })
  await f.dispatcher.recover(sessionId, f.prepare)
  await f.dispatcher.recover(sessionId, f.prepare)
  expect((await store.corrections(sessionId))[0]).toMatchObject({ notification: 'sent' })
  expect(f.verified.mock.calls.map(([, row]) => row.id)).toEqual([fixId, fixId])
  expect(f.send).not.toHaveBeenCalled()
})
