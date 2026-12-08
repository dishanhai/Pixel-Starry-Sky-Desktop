import { it, expect, vi } from 'vitest'
import type { EngineHost } from '@pixelsky/engine'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createTask, transition } from '../../../shared/aosk'
import { emptyRecord } from '../../../shared/aosk/assessment/record'
import { AoskStore } from './store'
import type { AoskDispatcher } from './dispatch'
import { advanceVerified } from './advance'
it('only hands off the verified predecessor once across two background notifications', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'aosk-advance-'))
  try {
    await mkdir(join(tmp, 's'))
    const store = new AoskStore(tmp)
    let task = createTask({
      id: 't',
      sessionId: 's',
      mode: 'automatic',
      strategy: 'phased',
      goal: 'Phase 1: inspect\nPhase 2: report',
      now: 1,
    })
    const stageId = task.stages[0].id
    task = transition(task, { type: 'dispatch', stageId, turnId: 'turn' }, 2)
    task = transition(task, { type: 'finish', stageId, turnId: 'turn', outcome: 'completed', evidence: ['check'] }, 3)
    task = transition(task, { type: 'verify', stageId, evidence: ['check'] }, 4)
    await store.save('s', { ...emptyRecord(), task }, 0)
    const send = vi.fn(async () => ({ queueId: 'q', status: 'queued' }))
    const invoke = (attached: boolean) =>
      advanceVerified('s', store, { send } as unknown as AoskDispatcher, {} as EngineHost, () => attached)
    await invoke(true)
    expect(send).not.toHaveBeenCalled()
    await Promise.allSettled([invoke(false), invoke(false)])
    expect(send).toHaveBeenCalledTimes(1)
    expect((await store.load('s'))?.data).toMatchObject({ activeDispatch: { stageId: task.stages[1].id } })
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
})
