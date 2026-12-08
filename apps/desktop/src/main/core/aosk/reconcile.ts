import type { SessionSnapshot, TurnOutcome, TurnUsage } from '@pixelsky/protocol'
import { isTask, observe, transition } from '../../../shared/aosk'
import type { AoskStore } from './store'

const row = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** Settle a closed console's own dispatch on a correlated, native completion receipt.
 * Never advances the queue, accesses credentials or starts a new engine session. */
export async function reconcileCompletion(
  store: Pick<AoskStore, 'load' | 'save'>,
  id: string,
  turnId: string,
  outcome: TurnOutcome,
  snapshot: () => SessionSnapshot | Promise<SessionSnapshot>,
  now = Date.now(),
  usage?: TurnUsage,
): Promise<void> {
  let snap: SessionSnapshot | undefined
  for (let attempt = 0; attempt < 3; attempt++) {
    const saved = await store.load(id)
    if (!saved || !row(saved.data)) return
    const { task, activeDispatch } = saved.data
    if (
      !isTask(task) ||
      task.sessionId !== id ||
      !row(activeDispatch) ||
      typeof activeDispatch.id !== 'string' ||
      typeof activeDispatch.stageId !== 'string'
    )
      return
    const stage = task.stages.find(s => s.id === activeDispatch.stageId)
    if (stage?.state !== 'running' || (stage.turnId && stage.turnId !== turnId)) return
    snap ??= await snapshot()
    if (
      snap.record.id !== id ||
      !snap.items.some(
        i => i.kind === 'user' && i.mode !== 'guidance' && i.id === activeDispatch.id && i.turnId === turnId,
      )
    )
      return
    const bound = stage.turnId ? task : transition(task, { type: 'bind', stageId: stage.id, turnId }, now)
    const finished = observe(bound, snap, now, { turnId, outcome, usage })
    if (finished === bound && task.state !== 'cancelled') return
    try {
      await store.save(id, { ...saved.data, task: finished, activeDispatch: null }, saved.revision)
      return
    } catch (error) {
      if (!(error instanceof Error) || !error.message.includes('AOSK_REVISION_CONFLICT') || attempt === 2) throw error
    }
  }
}
