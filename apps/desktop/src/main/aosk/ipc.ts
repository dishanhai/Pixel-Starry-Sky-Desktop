import { join } from 'node:path'
import { BrowserWindow, dialog } from 'electron'
import { windowLocale } from '../app/ui-language'
import { aoskMessages } from '../../shared/i18n/aoskMessages'
import { sensitiveInstruction } from '../core/aosk/policy'
import type { EngineEvent, MessageInput } from '@pixelsky/protocol'
import { logger } from '@pixelsky/engine'
import type { AoskTrace } from '../../shared/types/aosk-storage'
import type { AppContext } from '../app/context'
import { dataRoot } from '../app/data-dir'
import { AoskStore, TRACE_LIMIT } from '../core/aosk/store'
import { AoskDispatcher } from '../core/aosk/dispatch'
import { advanceVerified } from '../core/aosk/advance'
import { AoskWatchdog } from '../core/aosk/watchdog'
import { reconcileCompletion } from '../core/aosk/reconcile'
import { BackgroundSupervision } from '../core/aosk/background'
import { signedInEmail } from '../account/account'
import type { AoskModelRequest, AoskModelResult } from '../../shared/types/ai'
import * as ipc from '../ipc/guard'

/** Index host receipts only. Large outputs, diffs and approval parameters stay in the native record. */
function receipt(event: EngineEvent): AoskTrace | null {
  const at = Date.now()
  const type = event.type
  switch (event.type) {
    case 'item_completed': {
      const i = event.item
      if (i.kind === 'reasoning') return null
      const code = i.kind === 'command' && i.exitCode !== null ? ' (' + i.exitCode + ')' : ''
      return { at, type, ref: i.id, detail: [i.kind, 'status' in i ? i.status : ''].join(' ').trim() + code }
    }
    case 'approval_request':
      return { at, type, ref: event.request.requestId, detail: event.request.kind }
    case 'approval_resolved':
      return { at, type, ref: event.requestId, detail: '' }
    case 'turn_completed':
      return { at, type, ref: event.turnId, detail: event.outcome }
    case 'turn_started':
      return { at, type, ref: event.turnId, detail: '' }
    default:
      return null
  }
}

export function initAosk(
  ctx: AppContext,
  assess: (req: AoskModelRequest, signal: AbortSignal) => Promise<AoskModelResult>,
): void {
  const store = new AoskStore(join(dataRoot(), 'engine', 'sessions'))
  const enabled = new Set<string>()
  const generations = new Map<string, number>()
  const watchdog = new AoskWatchdog(
    (id, turn, reason) => {
      const host = ctx.engine
      if (!host) return
      void host
        .interruptTurn(id, turn)
        .then(accepted =>
          store.append(id, [
            {
              at: Date.now(),
              type: reason,
              ref: turn,
              detail: accepted ? 'interrupt requested' : 'turn no longer active',
            },
          ]),
        )
        .catch(error => log.warn('阶段中断请求失败', { error: String(error) }))
    },
    (id, turn) => {
      void store
        .append(id, [
          { at: Date.now(), type: 'no_progress', ref: turn, detail: 'No public item activity for 180 seconds' },
        ])
        .catch(error => log.warn('监测记录写入失败', { error: String(error) }))
    },
  )
  const dispatcher = new AoskDispatcher(watchdog)
  const pending = new Map<string, AoskTrace[]>()
  const windows = new Map<number, Map<string, number>>()
  const writes = new Set<Promise<void>>()
  const log = logger('aosk.trace')
  const attached = (id: string) => [...windows.values()].some(ids => ids.has(id))
  const observer = new BackgroundSupervision({
    store,
    assess,
    attached,
    account: signedInEmail,
    onSettled: id => {
      const host = ctx.engine
      if (host)
        void advanceVerified(id, store, dispatcher, host, () => attached(id)).catch(e =>
          log.warn('后台阶段未派发', { error: String(e) }),
        )
    },
    snapshot: id => (ctx.engine?.executionRecord(id) ? ctx.engine.openSession(id).snapshot : null),
    error: e => log.warn('后台监理未完成', { error: String(e) }),
  })
  let timer: NodeJS.Timeout | undefined
  const local = (id: unknown): string => {
    if (typeof id !== 'string' || !ctx.engine?.executionRecord(id)) throw new Error('Local session unavailable')
    return id
  }
  const flush = () => {
    clearTimeout(timer)
    timer = undefined
    for (const [id, batch] of pending) {
      const write = store.append(id, batch).catch(error => log.warn('监测索引写入失败', { error: String(error) }))
      writes.add(write)
      void write.finally(() => writes.delete(write))
    }
    pending.clear()
  }
  ipc.handle('aosk:watch', (e, id, mounted) => {
    const key = local(id)
    const sender = e.sender
    let ids = windows.get(sender.id)
    if (!ids) {
      ids = new Map()
      windows.set(sender.id, ids)
      const owner = sender.id
      const release = () => {
        const previous = windows.get(owner)
        windows.delete(owner)
        for (const id of previous?.keys() ?? []) if (enabled.has(id)) observer.mark(id)
      }
      sender.once('destroyed', release)
      sender.on('did-start-navigation', details => {
        if (details.isMainFrame && !details.isSameDocument) release()
      })
    }
    const count = ids.get(key) ?? 0
    if (mounted === true) {
      ids.set(key, count + 1)
      observer.invalidate(key)
    } else {
      if (count > 1) ids.set(key, count - 1)
      else ids.delete(key)
      if (enabled.has(key)) observer.mark(key)
    }
  })
  ipc.handle('aosk:load', async (_event, id: unknown) => {
    const key = local(id)
    const saved = await store.load(key)
    if (saved && active(saved.data)) enabled.add(key)
    return saved
  })
  ipc.handle('aosk:dispatch', async (event, id: unknown, input: MessageInput, revision: number) => {
    const key = local(id)
    const sensitive = typeof input?.text === 'string' && sensitiveInstruction(input.text)
    if (sensitive) {
      const win = BrowserWindow.fromWebContents(event.sender)
      if (!win) throw new Error('AOSK_REJECTED: Owner window unavailable')
      const lang = windowLocale(win) === 'en-US' ? 'en' : 'zh'
      const choice = await dialog.showMessageBox(win, {
        type: 'warning',
        message: aoskMessages['aosk.confirmRisk'][lang],
        detail: sensitive.slice(0, 1200),
        buttons: [aoskMessages['aosk.cancel'][lang], aoskMessages['aosk.allowOnce'][lang]],
        defaultId: 0,
        cancelId: 0,
      })
      if (choice.response !== 1) throw new Error('AOSK_REJECTED: Stage authorization declined')
    }
    return store.current(key, revision, data => dispatcher.send(ctx.engine!, key, data, input))
  })
  ipc.handle('aosk:save', async (_event, id: unknown, data: unknown, revision: number) => {
    const key = local(id)
    const saved = await store.save(key, data, revision)
    observer.invalidate(key)
    generations.set(key, saved)
    if (active(data)) {
      enabled.add(key)
      observer.mark(key)
    } else enabled.delete(key)
    return saved
  })
  ipc.handle('aosk:trace', async (_event, id: unknown) => {
    const key = local(id)
    flush()
    await Promise.all(writes)
    return store.trace(key)
  })
  ipc.handle('aosk:retention', (_event, id, days, revision) => store.retention(local(id), days, revision))
  ipc.handle('aosk:archive', (_event, id) => store.archive(local(id)))
  ipc.handle('aosk:memories', async (_event, id) => {
    const key = local(id)
    const host = ctx.engine!
    const project = host.executionRecord(key)!.projectId
    const sessions = host
      .sessions()
      .filter(s => s.record.projectId === project)
      .sort((a, b) => b.record.updatedAt - a.record.updatedAt)
      .slice(0, 24)
    const list = await Promise.all(sessions.map(s => store.memories(s.record.id)))
    return list
      .flat()
      .sort((a, b) => b.at - a.at)
      .slice(0, 24)
  })
  const clear = async (key: string, revision: number) => {
    flush()
    await store.clear(key, revision)
    generations.set(key, revision + 1)
    enabled.delete(key)
    pending.delete(key)
    observer.invalidate(key)
  }
  ipc.handle('aosk:clear', (_event, id, revision) => clear(local(id), revision))
  ipc.handle('aosk:abandon', async (_event, id, taskId, clientId, revision) => {
    const key = local(id),
      host = ctx.engine!
    const saved = await store.abandon(key, taskId, clientId, revision, async () => {
      await host.prepare(key)
      return host.open(key)
    })
    generations.set(key, saved.revision)
    if (!active(saved.data)) enabled.delete(key)
    watchdog.disarm(key)
    return saved.revision
  })
  const sweep = async () => {
    for (const s of ctx.engine?.sessions() ?? []) {
      if (s.state !== 'idle' || s.background) continue
      const id = s.record.id
      try {
        const value = await store.load(id)
        if (!value?.updatedAt || !value.retentionDays || Date.now() - value.updatedAt < value.retentionDays * 86400000)
          continue
        const r = value.data as {
          task?: { state: string }
          supervise?: boolean
          distill?: boolean
          activeDispatch?: unknown
        }
        if (
          !r.activeDispatch &&
          !r.supervise &&
          !r.distill &&
          (!r.task || ['completed', 'cancelled'].includes(r.task.state))
        )
          await clear(id, value.revision)
      } catch (error) {
        log.warn('单个监测记录未清理', { error: String(error) })
      }
    }
  }
  const clean = () => void sweep().catch(error => log.warn('监测保留期限清理失败', { error: String(error) }))
  // Reactivate opted-in monitors without opening every native transcript or replaying a send.
  let closing = false
  void (async () => {
    for (const session of ctx.engine?.sessions() ?? []) {
      if (closing) return
      const id = session.record.id
      if (generations.has(id)) continue
      try {
        const saved = await store.load(id)
        if (saved && !generations.has(id) && active(saved.data)) {
          enabled.add(id)
          observer.mark(id)
        }
      } catch (error) {
        log.warn('无法恢复监测记录', { error: String(error) })
      }
    }
  })()
  const first = setTimeout(clean, 60000)
  const maintenance = setInterval(clean, 86400000)
  ctx.hostListeners.add(msg => {
    if (msg.kind !== 'session' || !enabled.has(msg.sessionId)) return
    watchdog.event(msg.sessionId, msg.event)
    const row = receipt(msg.event)
    if (!row) return
    observer.mark(msg.sessionId)
    if (msg.event.type === 'turn_completed' && ![...windows.values()].some(ids => ids.has(msg.sessionId))) {
      const host = ctx.engine
      if (host)
        void reconcileCompletion(
          store,
          msg.sessionId,
          msg.event.turnId,
          msg.event.outcome,
          async () => host.openSession(msg.sessionId).snapshot,
          Date.now(),
          msg.event.usage,
        ).catch(e => log.warn('后台验收回执写入失败', { error: String(e) }))
    }
    const rows = pending.get(msg.sessionId) ?? []
    rows.push(row)
    pending.set(msg.sessionId, rows)
    if (rows.length >= TRACE_LIMIT) {
      flush()
      return
    }
    timer ??= setTimeout(flush, 250)
  })
  ctx.lifecycle.onShutdown(async () => {
    closing = true
    watchdog.close()
    await observer.close()
    clearTimeout(first)
    clearInterval(maintenance)
    flush()
    await Promise.all(writes)
  })
}

function active(data: unknown): boolean {
  const r = data as {
    task?: { state?: string }
    activeDispatch?: unknown
    supervise?: boolean
    distill?: boolean
  } | null
  return !!(
    r?.activeDispatch ||
    r?.supervise ||
    r?.distill ||
    (r?.task && !['cancelled', 'completed'].includes(r.task.state ?? ''))
  )
}
