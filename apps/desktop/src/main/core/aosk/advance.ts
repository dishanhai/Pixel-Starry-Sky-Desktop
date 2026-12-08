import { randomUUID } from 'node:crypto'
import type { EngineHost } from '@pixelsky/engine'
import { nextStage, transition } from '../../../shared/aosk'
import { readRecord } from '../../../shared/aosk/assessment/record'
import { stagePrompt } from '../../../shared/aosk/stagePrompt'
import { aoskMessages } from '../../../shared/i18n/aoskMessages'
import { sensitiveInstruction } from './policy'
import type { AoskDispatcher } from './dispatch'
import type { AoskStore } from './store'

/** An independently verified phase can hand off while its tab is closed. The intent is always durable first. */
export async function advanceVerified(
  id: string,
  store: AoskStore,
  dispatcher: AoskDispatcher,
  host: EngineHost,
  attached: () => boolean,
): Promise<void> {
  const saved = await store.load(id)
  const record = saved && readRecord(saved.data, id)
  const task = record?.task
  if (
    !saved ||
    !record ||
    !task ||
    attached() ||
    task.mode !== 'automatic' ||
    task.state !== 'ready' ||
    record.activeDispatch ||
    !task.stages.some(s => s.state === 'verified')
  )
    return
  const stage = nextStage(task)
  if (!stage) return
  const language = record.backgroundRoutes?.language ?? 'zh'
  const text = stagePrompt(task, stage, aoskMessages['aosk.instructions'][language])
  if (sensitiveInstruction(text)) {
    await store.save(id, { ...record, task: transition(task, { type: 'pause' }, Date.now()) }, saved.revision)
    return
  }
  const clientMessageId = randomUUID()
  const started = transition(task, { type: 'dispatch', stageId: stage.id }, Date.now())
  if (started === task) return
  const reserved = { ...record, task: started, activeDispatch: { stageId: stage.id, id: clientMessageId } }
  const revision = await store.save(id, reserved, saved.revision)
  try {
    await store.current(id, revision, data => dispatcher.send(host, id, data, { clientMessageId, text }))
  } catch (error) {
    if (String(error).includes('AOSK_REJECTED:')) {
      await store.save(
        id,
        {
          ...reserved,
          activeDispatch: null,
          task: transition(started, { type: 'dispatchRejected', stageId: stage.id }, Date.now()),
        },
        revision,
      )
    }
    throw error
  }
}
