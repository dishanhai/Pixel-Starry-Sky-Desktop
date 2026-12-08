import { isAbsolute, relative, resolve, sep } from 'node:path'
import type { EngineHost } from '@pixelsky/engine'
import type { MessageInput, SessionRecord } from '@pixelsky/protocol'
import { isTask } from '../../../shared/aosk'
import { currentChannel, executionSettings, type StageModel } from '../../../shared/aosk/execution'
import type { AoskWatchdog } from './watchdog'
import { hasNativeWork } from './session-admission'

function inside(a: string, b: string): boolean {
  const r = relative(a, b)
  return r !== '..' && !r.startsWith('..' + sep) && !isAbsolute(r)
}

/** Hold transient reservations until the host has accepted the input. Native queue state then owns the lock. */
export class AoskDispatcher {
  constructor(
    private readonly watchdog?: AoskWatchdog,
    private readonly channelModels?: (record: SessionRecord) => Promise<StageModel[]>,
  ) {}
  private readonly reserved = new Map<string, string[]>()

  async send(host: EngineHost, sessionId: string, raw: unknown, input: MessageInput) {
    const record = host.executionRecord(sessionId)
    const data = raw as { task?: unknown; activeDispatch?: { id?: string; stageId?: string } } | null
    if (
      !record ||
      !data ||
      !isTask(data.task) ||
      data.task.sessionId !== sessionId ||
      data.task.state !== 'running' ||
      !input ||
      typeof input.text !== 'string' ||
      !input.text.trim() ||
      input.text.length > 100_000 ||
      !/^[\w-]{1,128}$/.test(input.clientMessageId) ||
      data.activeDispatch?.id !== input.clientMessageId
    )
      throw new Error('AOSK_REJECTED: Invalid orchestration dispatch')
    const task = data.task
    if (task.budget !== null && task.budgetPolicy === 'hard')
      throw new Error('AOSK_REJECTED: This agent cannot enforce a pre-billing token cap')
    const stage = task.stages.find(s => s.id === data.activeDispatch?.stageId)
    if (
      !stage ||
      stage.state !== 'running' ||
      stage.turnId ||
      (task.budget !== null && (task.spent ?? 0) >= task.budget)
    )
      throw new Error('AOSK_REJECTED: Stage unavailable or budget exhausted')
    await host.prepare(sessionId)
    const candidate = host.executionRecord(sessionId)
    if (!candidate) throw new Error('AOSK_REJECTED: Session unavailable')
    const route = stage.execution
    const models = route && route.engine === candidate.engine && route.channel === currentChannel(candidate)
      ? route.channel === 'self'
        ? (await host.engineCatalog(candidate.engine)).models ?? []
        : route.model !== candidate.model ? await this.channelModels?.(candidate) ?? [] : []
      : []
    const latest = host.executionRecord(sessionId)
    if (!latest || latest.platform?.account !== candidate.platform?.account)
      throw new Error('AOSK_REJECTED: Session or account changed')
    const snapshot = host.openSession(sessionId).snapshot
    const own = route?.channel === 'self'
    const settings = executionSettings(route, latest, own ? models : [], snapshot.flags, own ? [] : models)
    if (hasNativeWork(snapshot) || snapshot.queuePaused)
      throw new Error('AOSK_REJECTED: Session has pending work or approval')
    const paths = [latest.cwd, ...(latest.extraDirs ?? [])].map(p => resolve(p))
    const held = [...this.reserved.values()].flat()
    for (const s of host.sessions()) {
      if (s.record.id === sessionId || (s.state === 'idle' && !s.background && !s.queue?.queued)) continue
      held.push(s.record.cwd, ...(s.record.extraDirs ?? []))
    }
    if (this.reserved.has(sessionId) || held.some(a => paths.some(b => inside(a, b) || inside(b, a))))
      throw new Error('AOSK_REJECTED: Workspace is in use by another task')
    const minutes = (raw as { stageTimeout?: number | null }).stageTimeout ?? null
    if (minutes !== null && ![1, 5, 15, 30, 60].includes(minutes))
      throw new Error('AOSK_REJECTED: Invalid stage timeout')
    if (task.budget !== null && task.stages.some(s => s.id !== stage.id && s.attempt && s.spent === null))
      throw new Error('AOSK_REJECTED: Missing prior usage receipt')
    this.reserved.set(sessionId, paths)
    this.watchdog?.arm(
      sessionId,
      input.clientMessageId,
      task.budget === null ? null : task.budget - (task.spent ?? 0),
      minutes,
    )
    try {
      // Use the existing user-selected engine, credentials and permission mode.
      return await host.send(sessionId, {
        text: input.text,
        clientMessageId: input.clientMessageId,
        ...(settings ? { settings } : {}),
        ...(input.attachments?.length ? { attachments: input.attachments } : {}),
        ...(input.files?.length ? { files: input.files } : {}),
      })
    } catch (error) {
      this.watchdog?.disarm(sessionId)
      throw error
    } finally {
      this.reserved.delete(sessionId)
    }
  }
}
