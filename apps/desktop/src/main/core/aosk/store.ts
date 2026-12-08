import { createHash, randomUUID } from 'node:crypto'
import { open, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { redact } from '@pixelsky/engine'
import type { AoskCallReceipt, AoskCorrectionReceipt, AoskEnvelope, AoskMemory, AoskTrace } from '../../../shared/types/aosk-storage'
import { DEFAULT_SUPERVISION_POLICY, type AoskSupervisionPolicy } from '../../../shared/types/aosk-storage'
import { isTask, type Task } from '../../../shared/aosk'
import type { SessionSnapshot } from '@pixelsky/protocol'
import { hasNativeWork } from './session-admission'
import { redactSecrets } from '../../../shared/secrets/scan'
import type { AoskScopeBinding } from '../../../shared/aosk/assessment/write-observation'

const MAX_BYTES = 4 * 1024 * 1024
export const TRACE_LIMIT = 512

type CallHistory = {
  rows: AoskCallReceipt[]
  archivedTokens: number
  archivedUnconfirmed?: number
}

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
  constructor(private readonly sessions: string, private readonly changed?: (id: string, revision: number) => void) {}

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

  async export(id: string, destination: string): Promise<void> {
    // Pin the active window and the immutable shard list together, without holding
    // the session's writer lane open while writing to a potentially slow drive.
    const { record, window, names } = await this.exclusive(id, async () => ({
      record: await this.load(id), window: await this.traceWindow(id), names: await this.archiveNames(id),
    }))
    if (!record) throw new Error('AOSK record unavailable')
    const files = names.map(name => ({ name, path: this.file(id, name) }))
    async function* json() {
      yield JSON.stringify({ schemaVersion: 1, sessionId: id, record, trace: window.slice(-TRACE_LIMIT) }).slice(0, -1)
        + ',"archive":['
      for (const [i, item] of files.entries()) {
        const data = await read(item.path)
        if (data === null) throw new Error('AOSK archive changed during export')
        yield (i ? ',' : '') + JSON.stringify({ name: item.name, data })
      }
      const pending = window.slice(0, -TRACE_LIMIT)
      if (pending.length) yield (files.length ? ',' : '') + JSON.stringify({ name: 'trace-window', data: pending })
      yield ']}'
    }
    const temporary = destination + '.' + randomUUID() + '.tmp'
    const output = await open(temporary, 'wx', 0o600)
    try {
      await pipeline(Readable.from(json()), output.createWriteStream())
      await rename(temporary, destination)
    } finally {
      await rm(temporary, { force: true })
    }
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
      this.changed?.(id, revision + 1)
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
      if ((await this.corrections(id)).some(row => row.phase !== 'resolved' && row.phase !== 'escalated'))
        throw new Error('Wait for the AOSK verification or reconcile it before clearing its record')
      await rm(this.file(id, 'aosk-trace.json'), { force: true })
      await rm(this.file(id, 'aosk-memory.json'), { force: true })
      await rm(this.file(id, 'aosk-acknowledgements.json'), { force: true })
      await rm(this.file(id, 'aosk-scope.json'), { force: true })
      await rm(this.file(id, 'aosk-calls.json'), { force: true })
      await rm(this.file(id, 'aosk-corrections.json'), { force: true })
      await rm(this.file(id, 'aosk-policy.json'), { force: true })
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

  private async readAcknowledgements(id: string): Promise<string[]> {
    const value = await read(this.file(id, 'aosk-acknowledgements.json'))
    if (value === null) return []
    if (!Array.isArray(value) || !value.every(key => typeof key === 'string'))
      throw new Error('Invalid AOSK acknowledgement record')
    return value
  }

  acknowledgements(id: string): Promise<string[]> {
    return this.exclusive(id, () => this.readAcknowledgements(id))
  }

  acknowledge(id: string, key: string): Promise<void> {
    if (typeof key !== 'string' || !key || key.length > 4096) throw new Error('Invalid AOSK alert key')
    return this.exclusive(id, async () => {
      const keys = await this.readAcknowledgements(id)
      if (keys.includes(key)) return
      await replace(this.file(id, 'aosk-acknowledgements.json'), JSON.stringify([...keys, key].slice(-512)))
    })
  }

  async scope(id: string): Promise<AoskScopeBinding> {
    const value = await read(this.file(id, 'aosk-scope.json')) as Partial<AoskScopeBinding> | null
    if (!value) return { extraDirs: [] }
    if ((value.workspace !== undefined && typeof value.workspace !== 'string')
      || !Array.isArray(value.extraDirs) || !value.extraDirs.every(path => typeof path === 'string'))
      throw new Error('Invalid AOSK workspace binding')
    return { workspace: value.workspace, extraDirs: value.extraDirs }
  }

  bindScope(id: string, kind: 'workspace' | 'grant' | 'clear', path?: string): Promise<AoskScopeBinding> {
    return this.exclusive(id, async () => {
      const current = await this.scope(id)
      const next = kind === 'clear' ? { extraDirs: [] } : kind === 'workspace'
        ? { ...current, workspace: path }
        : { ...current, extraDirs: [...new Set([...current.extraDirs, path!])] }
      if (next.extraDirs.length > 32) throw new Error('AOSK extra directory limit')
      await replace(this.file(id, 'aosk-scope.json'), JSON.stringify(next))
      return next
    })
  }

  async calls(id: string): Promise<AoskCallReceipt[]> {
    return (await this.callHistory(id)).rows
  }

  private async callHistory(id: string): Promise<CallHistory> {
    const value = await read(this.file(id, 'aosk-calls.json'))
    if (value === null) return { rows: [], archivedTokens: 0, archivedUnconfirmed: 0 }
    if (Array.isArray(value)) return { rows: value, archivedTokens: 0, archivedUnconfirmed: 0 }
    const history = value as Partial<CallHistory>
    if (!Array.isArray(history.rows) || typeof history.archivedTokens !== 'number') throw new Error('Invalid AOSK call record')
    if (history.archivedUnconfirmed !== undefined
      && (!Number.isSafeInteger(history.archivedUnconfirmed) || history.archivedUnconfirmed < 0))
      throw new Error('Invalid AOSK call tally')
    return { rows: history.rows, archivedTokens: history.archivedTokens, archivedUnconfirmed: history.archivedUnconfirmed }
  }

  private async archivedUnknownUsage(id: string, history: CallHistory) {
    if (history.archivedUnconfirmed !== undefined) return history.archivedUnconfirmed
    // Read legacy shards only for budget decisions and migration, not for routine UI polling.
    const recent = new Set(history.rows.map(row => row.id))
    const unresolved = new Set<string>()
    for (const name of await this.archiveNames(id)) {
      if (!name.startsWith('aosk-history-calls-')) continue
      const rows = await read(this.file(id, name))
      if (!Array.isArray(rows)) throw new Error('Invalid archived AOSK calls')
      for (const row of rows as AoskCallReceipt[]) if (!recent.has(row.id) && unconfirmedUsage(row)) unresolved.add(row.id)
    }
    return unresolved.size
  }

  async callLedger(id: string): Promise<{ knownTokens: number; unconfirmed: number }> {
    const history = await this.callHistory(id)
    return {
      knownTokens: history.rows.reduce((total, call) => total + callTokens(call), history.archivedTokens),
      unconfirmed: await this.archivedUnknownUsage(id, history) + history.rows.filter(unconfirmedUsage).length,
    }
  }

  saveCall(id: string, call: AoskCallReceipt): Promise<void> {
    return this.exclusive(id, async () => {
      const history = await this.callHistory(id)
      const archivedUnconfirmed = await this.archivedUnknownUsage(id, history)
      const calls = history.rows
      const index = calls.findIndex(receipt => receipt.id === call.id)
      if (index < 0) calls.push(call)
      else calls[index] = call
      const evicted = calls.splice(0, Math.max(0, calls.length - 128))
      if (evicted.length) {
        const body = JSON.stringify(evicted)
        const hash = createHash('sha256').update(body).digest('hex').slice(0, 24)
        await replace(this.file(id, 'aosk-history-calls-' + hash + '.json'), body)
      }
      await replace(this.file(id, 'aosk-calls.json'), JSON.stringify({
        rows: calls,
        archivedTokens: evicted.reduce((total, value) => total + callTokens(value), history.archivedTokens),
        archivedUnconfirmed: archivedUnconfirmed + evicted.filter(unconfirmedUsage).length,
      }))
    })
  }

  async corrections(id: string): Promise<AoskCorrectionReceipt[]> {
    const value = await read(this.file(id, 'aosk-corrections.json'))
    if (value === null) return []
    if (!Array.isArray(value)) throw new Error('Invalid AOSK correction record')
    return value
  }

  async policy(id: string): Promise<AoskSupervisionPolicy> {
    const value = await read(this.file(id, 'aosk-policy.json'))
    return value === null ? DEFAULT_SUPERVISION_POLICY : parsePolicy(value)
  }

  setPolicy(id: string, value: unknown): Promise<AoskSupervisionPolicy> {
    const policy = parsePolicy(value)
    return this.exclusive(id, async () => {
      await replace(this.file(id, 'aosk-policy.json'), JSON.stringify(policy))
      return policy
    })
  }

  saveCorrection(id: string, receipt: AoskCorrectionReceipt): Promise<void> {
    return this.exclusive(id, async () => {
      const rows = await this.corrections(id)
      const index = rows.findIndex(row => row.id === receipt.id)
      if (index < 0) rows.push(receipt)
      else rows[index] = receipt
      await replace(this.file(id, 'aosk-corrections.json'), JSON.stringify(rows.slice(-128)))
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

function unconfirmedUsage(row: AoskCallReceipt): boolean {
  return row.status === 'unknown' || row.status === 'running' || (row.status === 'succeeded' && !row.usage)
}

function callTokens(receipt: AoskCallReceipt): number {
  const usage = receipt.usage
  return usage ? usage.input + usage.output + usage.cacheRead + usage.cacheWrite : 0
}

function parsePolicy(value: unknown): AoskSupervisionPolicy {
  const p = (value ?? {}) as Partial<AoskSupervisionPolicy>
  if (p.interval !== 6000 && p.interval !== 15000 && p.interval !== 30000 && p.interval !== 60000)
    throw Error('Invalid AOSK supervision interval')
  if (p.minimumLevel !== 1 && p.minimumLevel !== 2 && p.minimumLevel !== 3) throw Error('Invalid AOSK risk threshold')
  if (p.effort !== null && p.effort !== 'low' && p.effort !== 'medium' && p.effort !== 'high') throw Error('Invalid AOSK effort')
  if (p.tokenBudget !== null && (typeof p.tokenBudget !== 'number' || !Number.isSafeInteger(p.tokenBudget) || p.tokenBudget < 1))
    throw Error('Invalid AOSK token budget')
  if (typeof p.automatic !== 'boolean') throw Error('Invalid AOSK automatic policy')
  const { interval, minimumLevel, effort, tokenBudget, automatic } = p
  return { interval, minimumLevel, effort, tokenBudget, automatic }
}
