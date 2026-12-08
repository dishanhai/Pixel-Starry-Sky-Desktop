import { describe, expect, it, vi } from 'vitest'
import type { SessionSnapshot } from '@pixelsky/protocol'
import { createTask, transition } from '../../../shared/aosk'
import { reconcileCompletion } from './reconcile'

function fixture() {
  const init = createTask({ id: 't', sessionId: 's', goal: 'inspect', now: 1 })
  const task = transition(init, { type: 'dispatch', stageId: 'p1-s1' }, 2)
  const saved = {
    data: { version: 1, task, activeDispatch: { id: 'client', stageId: 'p1-s1' }, reports: ['prior'] },
    revision: 4,
  }
  const snapshot = {
    record: { id: 's' },
    items: [
      { kind: 'user', id: 'client', turnId: 'turn', text: 'inspect' },
      { kind: 'command', id: 'cmd', status: 'completed', exitCode: 0 },
    ],
  } as SessionSnapshot
  return { saved, snapshot }
}
describe('background AOSK reconciliation (synthetic host)', () => {
  it('binds by client message + turn id, finishes without stats, preserves concurrent fields', async () => {
    const { saved, snapshot } = fixture()
    const store = {
      load: vi
        .fn()
        .mockResolvedValueOnce(saved)
        .mockResolvedValueOnce({ ...saved, revision: 5, data: { ...saved.data, distill: true } }),
      save: vi.fn().mockRejectedValueOnce(new Error('AOSK_REVISION_CONFLICT')).mockResolvedValueOnce(6),
    }
    const open = vi.fn(() => snapshot)
    await reconcileCompletion(store, 's', 'turn', 'completed', open, 5)
    expect(open).toHaveBeenCalledTimes(1)
    expect(store.save).toHaveBeenLastCalledWith(
      's',
      expect.objectContaining({
        distill: true,
        activeDispatch: null,
        reports: ['prior'],
        task: expect.objectContaining({
          state: 'awaiting_verification',
          spent: null,
          stages: [expect.objectContaining({ turnId: 'turn', evidence: ['cmd'] })],
        }),
      }),
      5,
    )
  })
  it('ignores unrelated turns and cancelled/replaced dispatches on a CAS conflict', async () => {
    const { saved, snapshot } = fixture()
    const store = { load: vi.fn().mockResolvedValue(saved), save: vi.fn() }
    await reconcileCompletion(store, 's', 'different', 'completed', () => snapshot)
    expect(store.save).not.toHaveBeenCalled()
    store.save.mockRejectedValueOnce(new Error('AOSK_REVISION_CONFLICT'))
    store.load
      .mockResolvedValueOnce(saved)
      .mockResolvedValueOnce({ ...saved, data: { ...saved.data, activeDispatch: null } })
    await reconcileCompletion(store, 's', 'turn', 'failed', () => snapshot)
    expect(store.save).toHaveBeenCalledTimes(1)
  })
})
