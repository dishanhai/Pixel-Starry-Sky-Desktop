import { nextStage, transition, type Task, type Stage } from '../../../../../shared/aosk'
import { tr } from '@/i18n/core'
import { stagePrompt } from '../../../../../shared/aosk/stagePrompt'
import { emptyRecord, type Report } from './record'
import type { MessageInput } from '@pixelsky/protocol'

export type StageInput = (instruction: string) => Pick<MessageInput, 'text' | 'attachments' | 'files'>

export function stageInstruction(task: Task, stage: Stage): string {
  return stagePrompt(task, stage, tr('aosk.instructions'))
}

/** Invoked only from the native welcome-screen creation flow, against its new session ID. */
export async function startCreated(
  task: Task,
  reports: Report[],
  compose: StageInput = text => ({ text }),
  backgroundRoutes?: import('./record').BackgroundRoutes,
) {
  const stage = nextStage(task)
  if (!stage || !window.pixelsky) throw Error(tr('aosk.limited'))
  const api = window.pixelsky.aosk
  const clientMessageId = crypto.randomUUID()
  const record = {
    ...emptyRecord(),
    backgroundRoutes,
    reports,
    supervise: task.stages.length > 1,
    distill: task.stages.length > 1,
    task: transition(task, { type: 'dispatch', stageId: stage.id }, Date.now()),
    activeDispatch: { id: clientMessageId, stageId: stage.id },
  }
  const revision = await api.save(task.sessionId, record, 0)
  try {
    await api.dispatch(task.sessionId, { ...compose(stageInstruction(task, stage)), clientMessageId }, revision)
  } catch (e) {
    if (String(e).includes('AOSK_REJECTED:'))
      await api.save(
        task.sessionId,
        {
          ...record,
          task: transition(record.task, { type: 'dispatchRejected', stageId: stage.id }, Date.now()),
          activeDispatch: null,
        },
        revision,
      )
    throw e
  }
}
