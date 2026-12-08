import { createHash, randomUUID } from 'node:crypto'
import { readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { redact } from '@pixelsky/engine'
import type { AoskEnvelope, AoskMemory, AoskTrace } from '../../../shared/types/aosk-storage'
import { isTask, type Task } from '../../../shared/aosk'
import type { SessionSnapshot } from '@pixelsky/protocol'
import { hasNativeWork } from './session-admission'
import { redactSecrets } from '../../../shared/secrets/scan'

const MAX_BYTES = 4 * 1024 * 1024
export const TRACE_LIMIT = 512

async function read(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

async function replace(path: string, json: string): Promise<void> {
  const temporary = path + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(temporary, json, { mode: 0o600, flag: 'wx' })
    await rename(temporary, path)
  } finally {
    await rm(temporary, { force: true })
  }
}

/** One writer per session, across all desktop windows. The existing session owns these files. */
export class AoskStore {
  private readonly writers = new Map<string, Promise<unknown>>()
  constructor(private readonly sessions: string) {}

  private file(id: string, name: string): string {
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id)) throw new Error('Invalid local session')
    return join(this.sessions, id, name)
  }

  private async exclusive<T>(id: string, run: () => Promise<T>): Promise<T> {
    const pending = (this.writers.get(id) ?? Promise.resolve()).catch(() => {}).then(run)
    this.writers.set(id, pending)
    try {
      return await pending
    } finally {
      if (this.writers.get(id) === pending) this.writers.delete(id)
    }
  }

  async load(id: string): Promise<AoskEnvelope | null> {
    const value = await read(this.file(id, 'aosk.json'))
    if (value === null) return null
    if (
      typeof value !== 'object' ||
      !('revision' in value) ||
      !Number.isSafeInteger(value.revision) ||
      !('data' in value)
    )
      throw new Error('Invalid orchestration record')
    return value as AoskEnvelope
  }

  private accepted(id: string, saved: AoskEnvelope | null): AoskMemory | null {
    const task = (saved?.data as { task?: unknown } | null)?.task
    if (!isTask(task) || task.state !== 'completed' || task.sessionId !== id) return null
    return {
      sessionId: id,
      taskId: task.id,
      goal: task.spec.goal.slice(0, 500),
      at: saved?.updatedAt ?? 0,
      evidence: task.stages.flatMap(s => s.evidence).slice(-12),
    }
  }

  async memories(id: string): Promise<AoskMemory[]> {
    const old = await read(this.file(id, 'aosk-memory.json'))
    const current = this.accepted(id, await this.load(id))
    const rows = (Array.isArray(old) ? old : []).filter(
      (m: AoskMemory) =>
        m &&
        m.sessionId === id &&
        typeof m.goal === 'string' &&
        Array.isArray(m.evidence) &&
        m.taskId !== current?.taskId,
    )
    return current ? [...rows, current] : rows
  }

  private async archiveNames(id: string): Promise<string[]> {
    return (await readdir(this.file(id, '.')))
      .filter(name => /^aosk-(?:history|events)-[a-zA-Z0-9-]+\.json$/.test(name))
      .sort()
  }

  async archive(id: string): Promise<unknown[]> {
    const chunks: unknown[] = []
    let bytes = 0
    for (const name of await this.archiveNames(id)) {
      const file = this.file(id, name)
      bytes += (await stat(file)).size
      if (bytes > 48 * 1024 * 1024) throw new Error('Archive exceeds the single JSON export limit')
      chunks.push({ name, data: await read(file) })
    }
    const pending = (await this.traceWindow(id)).slice(0, -TRACE_LIMIT)
    if (pending.length) chunks.push({ name: 'trace-window', data: pending })
    return chunks
  }

  save(id: string, data: unknown, revision: number): Promise<number> {
    if (!Number.isSafeInteger(revision) || revision < 0 || !data || typeof data !== 'object' || Array.isArray(data))
      throw new Error('Invalid orchestration update')
    const encoded = JSON.stringify(data, (_key, value: unknown) =>
      typeof value === 'string' ? redactSecrets(redact(value)) : value,
    )
    if (Buffer.byteLength(encoded) > MAX_BYTES) throw new Error('Orchestration record exceeds size limit')
    return this.exclusive(id, async () => {
      const previous = await this.load(id)
      if ((previous?.revision ?? 0) !== revision) throw new Error('AOSK_REVISION_CONFLICT')
      const prior = previous?.data as { task?: { id: string }; reports?: { id: string }[] } | undefined
      const next = data as { task?: { id: string }; reports?: { id: string }[] }
      if (prior?.task && prior.task.id !== next.task?.id) {
        await replace(this.file(id, 'aosk-history-' + revision + '.json'), JSON.stringify(previous))
      } else if (prior?.reports?.length && Array.isArray(next.reports)) {
        const currentIds = new Set(next.reports.map(r => r.id))
        const evicted = prior.reports.filter(r => !currentIds.has(r.id))
        if (evicted.length)
          await replace(this.file(id, 'aosk-history-' + revision + '.json'), JSON.stringify({ reports: evicted }))
      }
      const memory = this.accepted(id, previous)
      if (memory && memory.taskId !== (data as { task?: { id?: string } }).task?.id) {
        const rows = await this.memories(id)
        await replace(this.file(id, 'aosk-memory.json'), JSON.stringify(rows.slice(-32)))
      }
      const meta = { revision: revision + 1, retentionDays: previous?.retentionDays ?? 30, updatedAt: Date.now() }
      await replace(this.file(id, 'aosk.json'), JSON.stringify(meta).slice(0, -1) + ',"data":' + encoded + '}')
      return revision + 1
    })
  }

  async retention(id: string, days: number, revision: number): Promise<void> {
    if (![1, 7, 30, 90, 365].includes(days)) throw new Error('Invalid retention')
    await this.exclusive(id, async () => {
      const previous = await this.load(id)
      if (!previous || previous.revision !== revision) throw new Error('AOSK_REVISION_CONFLICT')
      await replace(this.file(id, 'aosk.json'), JSON.stringify({ ...previous, retentionDays: days }))
    })
  }

  async clear(id: string, revision: number): Promise<void> {
    await this.current(id, revision, async data => {
      const record = data as { task?: { state?: string }; activeDispatch?: unknown }
      if (record.activeDispatch || (record.task && !['completed', 'cancelled'].includes(record.task.state ?? '')))
        throw new Error('Finish or cancel the task before clearing its record')
      await rm(this.file(id, 'aosk-trace.json'), { force: true })
      await rm(this.file(id, 'aosk-memory.json'), { force: true })
      for (const name of await this.archiveNames(id)) await rm(this.file(id, name))
      // Preserve the generation so stale windows cannot recreate a deleted task.
      await replace(
        this.file(id, 'aosk.json'),
        JSON.stringify({
          revision: revision + 1,
          data: {
            version: 1,
            task: null,
            activeDispatch: null,
            reports: [],
            seen: {},
            supervise: false,
            distill: false,
          },
        }),
      )
    })
  }

  /** An explicit user decision after a crash between persisting and submitting an intent.
   * Serialize against dispatch AND save. A late send holding the old revision is rejected. */
  async abandon(
    id: string,
    taskId: string,
    clientId: string,
    revision: number,
    inspect: () => Promise<SessionSnapshot>,
  ): Promise<AoskEnvelope> {
    return this.exclusive(id, async () => {
      const saved = await this.load(id)
      if (!saved || saved.revision !== revision) throw Error('AOSK_REVISION_CONFLICT')
      const data = saved.data as { task?: unknown; activeDispatch?: { id: string; stageId: string } | null }
      const task = data?.task,
        intent = data?.activeDispatch
      if (
        !isTask(task) ||
        task.id !== taskId ||
        task.sessionId !== id ||
        !intent ||
        intent.id !== clientId ||
        !task.stages.some(s => s.id === intent.stageId && s.state === 'running' && !s.turnId)
      )
        throw Error('AOSK_INTENT_CHANGED')
      const snap = await inspect()
      if (
        snap.record.id !== id ||
        snap.record.tui ||
        hasNativeWork(snap) ||
        snap.items.some(
          i =>
            i.kind === 'user' &&
            (i.id === clientId || i.id.startsWith(clientId + '-retry-') || i.id.startsWith(clientId + '-reconnect-')),
        )
      )
        throw Error('AOSK_NATIVE_ACTIVITY')
      const now = Date.now()
      const closed: Task = {
        ...task,
        state: 'cancelled',
        stages: task.stages.map(s => (s.id === intent.stageId ? { ...s, state: 'unconfirmed' } : s)),
        events: [...task.events, { seq: task.events.length + 1, type: 'abandon', stageId: intent.stageId, at: now }],
      }
      const updated = {
        ...saved,
        revision: revision + 1,
        updatedAt: now,
        data: { ...data, task: closed, activeDispatch: null },
      }
      await replace(this.file(id, 'aosk.json'), JSON.stringify(updated))
      return updated
    })
  }

  current<T>(id: string, revision: number, run: (data: unknown) => Promise<T>): Promise<T> {
    return this.exclusive(id, async () => {
      const saved = await this.load(id)
      if (!saved || saved.revision !== revision) throw new Error('AOSK_REVISION_CONFLICT')
      return run(saved.data)
    })
  }

  private async traceWindow(id: string): Promise<AoskTrace[]> {
    const value = await read(this.file(id, 'aosk-trace.json'))
    if (value === null) return []
    if (!Array.isArray(value)) throw new Error('Invalid orchestration trace')
    return value
  }

  async trace(id: string): Promise<AoskTrace[]> {
    return (await this.traceWindow(id)).slice(-TRACE_LIMIT)
  }

  append(id: string, batch: AoskTrace[]): Promise<void> {
    return this.exclusive(id, async () => {
      const events = [...(await this.traceWindow(id)), ...batch]
      while (events.length >= 2 * TRACE_LIMIT) {
        const old = events.splice(0, TRACE_LIMIT)
        const body = JSON.stringify(old)
        const digest = createHash('sha256').update(body).digest('hex').slice(0, 24)
        await replace(this.file(id, 'aosk-events-' + old[0].at + '-' + digest + '.json'), body)
      }
      await replace(this.file(id, 'aosk-trace.json'), JSON.stringify(events))
    })
  }
}
