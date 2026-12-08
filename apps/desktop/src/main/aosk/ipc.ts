import { extname, join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { app, BrowserWindow, dialog } from 'electron'
import { windowLocale } from '../app/ui-language'
import { aoskMessages } from '../../shared/i18n/aoskMessages'
import { sensitiveInstruction } from '../core/aosk/policy'
import { CHAT_PROJECT_ID, type EngineEvent, type Item, type MessageInput } from '@pixelsky/protocol'
import { logger } from '@pixelsky/engine'
import type { AoskCorrectionReceipt, AoskTrace } from '../../shared/types/aosk-storage'
import type { AppContext } from '../app/context'
import { dataRoot } from '../app/data-dir'
import { AoskStore, TRACE_LIMIT } from '../core/aosk/store'
import { AoskDispatcher } from '../core/aosk/dispatch'
import { advanceVerified } from '../core/aosk/advance'
import { AoskWatchdog } from '../core/aosk/watchdog'
import { reconcileCompletion } from '../core/aosk/reconcile'
import { BackgroundSupervision } from '../core/aosk/background'
import { PathResolver, WorkspaceScopeResolver, verifyPathIncident } from '../core/aosk/path-scope'
import { ModelSupervision } from '../core/aosk/model-supervision'
import { aoskModelContext } from '../core/aosk/model-context'
import { CorrectionDispatch } from '../core/aosk/correction'
import { aoskModelRequest } from '../ai/ipc'
import { backgroundModel, readRecord } from '../../shared/aosk/assessment/record'
import { publicEvidence, writeRisk } from '../../shared/aosk/assessment/evidence'
import { nativePathAlerts } from '../core/aosk/native-path'
import { hasNativeWork } from '../core/aosk/session-admission'
import { redactTaskText } from '../core/ai/aosk'
import { checkProvider, platformGroupModels } from '../platform/platform'
import { platformModelSupportsEngine } from '../../shared/platform-models'
import { signedInEmail } from '../account/account'
import type { AoskModelCheckpoint, AoskModelRequest, AoskModelResult } from '../../shared/types/ai'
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
  assess: (req: AoskModelRequest, signal?: AbortSignal, progress?: (step: AoskModelCheckpoint) => Promise<void>) => Promise<AoskModelResult>,
): void {
  const windows = new Map<number, Map<string, number>>()
  const changed = (id: string, revision: number) => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (window.isDestroyed() || window.webContents.isDestroyed() || !windows.get(window.webContents.id)?.has(id)) continue
      try { window.webContents.send('aosk:changed', id, revision) } catch (error) {
        logger('aosk.trace').debug('监理记录已保存，窗口订阅已断开', { error: String(error) })
      }
    }
  }
  const store = new AoskStore(join(dataRoot(), 'engine', 'sessions'), changed)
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
  const dispatcher = new AoskDispatcher(watchdog, async record => {
    const ids = record.platform && signedInEmail() === record.platform.account
      ? (await platformGroupModels(record.platform.groupId) ?? []).filter(model => platformModelSupportsEngine(model, record.engine))
      : checkProvider(record, ctx.providers)?.models.map(model => model.id) ?? []
    return ids.map(id => ({ id, efforts: [] }))
  })
  const pending = new Map<string, AoskTrace[]>()
  const writes = new Set<Promise<void>>()
  const log = logger('aosk.trace')
  const attached = (id: string) => [...windows.values()].some(ids => ids.has(id))
  const snapshot = (id: string) => ctx.engine?.executionRecord(id) ? ctx.engine.openSession(id).snapshot : null
  const auto = new Map<string, { itemId: string; language: 'zh' | 'en'; deadline: number }>()
  const model = new ModelSupervision(store, snapshot, assess, async (id, item) => {
    const published = await ctx.engine!.publishSupervision(id, item)
    if (published && item.level === 2 && item.role === 'supervise' && item.needsCorrection && (await store.policy(id)).automatic) {
      const saved = await store.load(id)
      const record = saved && readRecord(saved.data, id)
      const snap = snapshot(id)
      if (record?.supervise && record.task?.budget == null && snap?.record.engine === 'codex' && snap.record.permissionMode === 'plan') {
        auto.set(id, { itemId: item.id, language: record.backgroundRoutes?.language ?? 'zh', deadline: Date.now() + 120_000 })
        tryAutomatic(id)
      }
    }
    return published
  }, async snapshot => aoskModelContext(snapshot, (await scopeFor(snapshot.record)).workspaceDirectory() ?? ''))
  const notifyCorrection = async (id: string, row: AoskCorrectionReceipt, verified: boolean) => {
    const saved = await store.load(id)
    const record = saved && readRecord(saved.data, id)
    const language = record?.backgroundRoutes?.language ?? (windowLocale() === 'en-US' ? 'en' : 'zh')
    const items = snapshot(id)?.items
    const original = items?.find(item => item.kind === 'aosk' && item.id === row.messageId)
    const userItemId = row.userItemId ?? (original?.kind === 'aosk' ? original.userItemId : undefined)
    const noticeId = row.id + (verified ? '-verified' : '-escalated')
    if (items?.some(item => item.id === noticeId)) return true
    if (!userItemId) return false
    return await ctx.engine?.publishSupervision(id, {
      kind: 'aosk', id: noticeId, at: Date.now(), role: 'correction', level: 2,
      userItemId, text: aoskMessages[verified ? 'aosk.correction.verified' : 'aosk.correction.escalated'][language],
      evidenceIds: [row.messageId, ...(verified ? row.verificationIds ?? [] : row.evidenceIds)],
    }) ?? false
  }
  const corrections = new CorrectionDispatch({
    store, snapshot,
    allowsCheck: async (record, cwd) => writeRisk((await scopeFor(record)).inspect(cwd)) === null,
    send: (id, input, readOnly) => readOnly ? ctx.engine!.sendSupervisionCheck(id, input) : ctx.engine!.send(id, input),
    verified: (id, row) => notifyCorrection(id, row, true),
    escalated: (id, row) => notifyCorrection(id, row, false),
  })
  function tryAutomatic(id: string) {
    const candidate = auto.get(id)
    if (!candidate) return
    if (Date.now() > candidate.deadline) { auto.delete(id); return }
    const snap = snapshot(id)
    if (!snap || hasNativeWork(snap) || snap.queuePaused) return
    auto.delete(id)
    void (async () => {
      const saved = await store.load(id)
      const record = saved && readRecord(saved.data, id)
      const policy = await store.policy(id)
      if (policy.automatic && policy.tokenBudget === null && record?.supervise && record.task?.budget == null)
        await corrections.dispatch(id, candidate.itemId, 'automatic', candidate.language)
    })().catch(error => log.warn('自动复核未派发', { error: String(error) }))
  }
  const scopeFor = async (record: ConstructorParameters<typeof WorkspaceScopeResolver>[0] & { id: string }) =>
    new WorkspaceScopeResolver(record, ctx.engine?.projects().find(p => p.id === CHAT_PROJECT_ID)?.path, await store.scope(record.id))
  const observer = new BackgroundSupervision({
    store,
    assess: (req, signal, id) => model.run(id, req, signal),
    attached,
    account: signedInEmail,
    onSettled: id => {
      const host = ctx.engine
      if (host)
        void advanceVerified(id, store, dispatcher, host, () => attached(id)).catch(e =>
          log.warn('后台阶段未派发', { error: String(e) }),
        )
    },
    snapshot,
    scopeFor,
    policy: id => store.policy(id),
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
      if (enabled.has(key)) observer.mark(key)
    } else {
      if (count > 1) ids.set(key, count - 1)
      else ids.delete(key)
      if (enabled.has(key)) observer.mark(key)
    }
  })
  ipc.handle('aosk:load', async (_event, id: unknown) => {
    const key = local(id)
    const saved = await store.load(key)
    if (saved && active(saved.data) && !enabled.has(key)) {
      enabled.add(key)
      observer.mark(key)
    }
    return saved
  })
  ipc.handle('aosk:assess', (_event, id, request) => {
    const input = aoskModelRequest(request)
    return model.run(local(id), input, undefined, input.purpose === 'change-review')
  })
  ipc.handle('aosk:cancelAssessment', (_event, id, request) => {
    const key = local(id)
    if (typeof request === 'string') model.cancel(key, request)
  })
  ipc.handle('aosk:policy', (_event, id) => store.policy(local(id)))
  ipc.handle('aosk:setPolicy', (_event, id, policy) => store.setPolicy(local(id), policy))
  ipc.handle('aosk:calls', async (_event, id, includeResponses) => {
    const calls = await model.calls(local(id))
    return includeResponses === true ? calls : calls.map(({ publicResponse: _response, ...summary }) => summary)
  })
  ipc.handle('aosk:corrections', (_event, id) => store.corrections(local(id)))
  ipc.handle('aosk:correct', async (event, id, messageId) => {
    const key = local(id)
    if (typeof messageId !== 'string') throw new Error('Invalid AOSK message ID')
    const message = snapshot(key)?.items.find(item => item.kind === 'aosk' && item.id === messageId)
    if (message?.kind !== 'aosk') throw new Error('AOSK message unavailable')
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win) throw new Error('AOSK message owner unavailable')
    const language = windowLocale(win) === 'en-US' ? 'en' : 'zh'
    const choice = await dialog.showMessageBox(win, {
      type: 'question', message: aoskMessages['aosk.correction.confirm'][language], detail: message.text.slice(0, 1200),
      buttons: [aoskMessages['aosk.cancel'][language], aoskMessages['aosk.correction.request'][language]],
      defaultId: 0, cancelId: 0,
    })
    if (choice.response !== 1) return null
    const saved = await store.load(key)
    const record = saved && readRecord(saved.data, key)
    if (record?.task?.budget != null) throw new Error('AOSK task budget prevents a separate correction turn')
    return corrections.dispatch(key, messageId, 'user', language)
  })
  ipc.handle('aosk:recheck', async (_event, id, ref: unknown, mark: unknown) => {
    const key = local(id)
    if (typeof ref !== 'string' || typeof mark !== 'boolean') throw new Error('Invalid AOSK incident action')
    for (let attempt = 0; attempt < 3; attempt++) {
      const saved = await store.load(key)
      const record = saved && readRecord(saved.data, key)
      const snap = snapshot(key)
      const incident = record?.incidents?.find(row => row.id === ref)
      if (!saved || !record?.incidents || !snap || !incident?.entry.write) throw new Error('AOSK path incident unavailable')
      const scope = await scopeFor(snap.record)
      const verified = verifyPathIncident(scope, snap.items, incident)
      const now = Date.now()
      const incidents = record.incidents.map(row => row.id === ref ? {
        ...row, recheckedAt: now, recheckVerified: verified, ...(mark ? { falsePositiveAt: now } : {}),
        state: verified ? 'resolved' as const : row.level === 3 ? 'action_required' as const : 'escalated' as const,
      } : row)
      try {
        await store.save(key, { ...record, incidents }, saved.revision)
        return verified
      } catch (error) {
        if (!(error instanceof Error) || error.message !== 'AOSK_REVISION_CONFLICT' || attempt === 2) throw error
      }
    }
    throw new Error('AOSK path incident changed during recheck')
  })
  ipc.handle('aosk:reply', async (event, id, messageId: unknown, input: unknown) => {
    const key = local(id)
    if (typeof messageId !== 'string' || typeof input !== 'string' || !input.trim() || input.length > 2000)
      throw new Error('Invalid AOSK reply')
    const snap = snapshot(key)
    const message = snap?.items.find(item => item.id === messageId && item.kind === 'aosk')
    if (!snap || message?.kind !== 'aosk' || message.role === 'reply') throw new Error('AOSK message is unavailable')
    const user = snap.items.findLast(item => item.kind === 'user' && item.mode !== 'guidance')
    const language = windowLocale(BrowserWindow.fromWebContents(event.sender) ?? undefined) === 'en-US' ? 'en' : 'zh'
    const previousTurn = () => ({ ok: false as const, problem: 'failed' as const, detail: aoskMessages['aosk.message.replyHistory'][language] })
    if (!user || user.kind !== 'user' || !message.userItemId || message.userItemId !== user.id) return previousTurn()
    const text = redactTaskText(input.trim())
    const replyId = 'aosk-reply-' + createHash('sha256').update(JSON.stringify([user.id, messageId, text])).digest('hex').slice(0, 32)
    const saved = await store.load(key)
    const record = saved && readRecord(saved.data, key)
    const routes = record?.backgroundRoutes
    const route = backgroundModel(routes)
    if (!route) return { ok: false, problem: 'model', detail: 'AOSK supervisor route unavailable' }
    if (route.source === 'platform') {
      const email = signedInEmail()
      if (!email || createHash('sha256').update(email.toLowerCase()).digest('hex') !== routes?.account)
        return { ok: false, problem: 'signedOut', detail: '' }
    }
    if (!snap.items.some(item => item.id === replyId)) {
      const delivered = await ctx.engine!.publishSupervision(key, {
        kind: 'aosk', id: replyId, at: Date.now(), role: 'reply', level: 1, text, userItemId: user.id, evidenceIds: [messageId],
      })
      if (!delivered) return previousTurn()
    }
    // Do not call a model with evidence from one turn and a request attached to the next.
    if (snapshot(key)?.items.findLast(item => item.kind === 'user' && item.mode !== 'guidance')?.id !== user.id) return previousTurn()
    const refs = new Set(message.evidenceIds)
    const evidence = snap.items.filter(item => refs.has(item.id)).slice(-12).flatMap(item => publicEvidence(item) ?? [])
    return model.run(key, aoskModelRequest({
      ...route, requestId: randomUUID(), role: 'supervise', purpose: 'supervision-reply', language: routes?.language ?? 'zh',
      goal: user.text,
      evidence: [...evidence, { id: messageId, text: message.text }, { id: replyId, text: 'User follow-up\n' + text }],
    }), undefined, true)
  })
  ipc.handle('aosk:inspectWrites', async (_event, id, refs: unknown) => {
    const key = local(id)
    if (!Array.isArray(refs) || refs.length > 128 || !refs.every(ref => typeof ref === 'string' && ref.length <= 300))
      throw new Error('Invalid AOSK evidence references')
    const snapshot = ctx.engine!.openSession(key).snapshot
    return (await scopeFor(snapshot.record)).observe(snapshot.items, new Set<string>(refs))
  })
  ipc.handle('aosk:workspace', (_event, id) => store.scope(local(id)))
  ipc.handle('aosk:bindWorkspace', async (event, id, kind: unknown) => {
    const key = local(id)
    if (kind === 'clear') return store.bindScope(key, kind)
    if (kind !== 'workspace' && kind !== 'grant') throw new Error('Invalid AOSK workspace action')
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win) throw new Error('AOSK workspace owner unavailable')
    const language = windowLocale(win) === 'en-US' ? 'en' : 'zh'
    const result = await dialog.showOpenDialog(win, {
      title: aoskMessages[kind === 'workspace' ? 'aosk.scope.bind' : 'aosk.scope.grant'][language],
      properties: ['openDirectory'],
    })
    if (result.canceled || !result.filePaths[0]) return store.scope(key)
    const path = new PathResolver().directory(result.filePaths[0])
    if (!path) throw new Error('AOSK directory is not accessible')
    return store.bindScope(local(key), kind, path)
  })
  async function reportProtectedWrite(id: string, item: Extract<Item, { kind: 'file_change' }>) {
    const snap = snapshot(id)
    if (!snap) return
    const user = snap.items.findLast(row => row.kind === 'user' && row.mode !== 'guidance')
    const saved = await store.load(id)
    const record = saved && readRecord(saved.data, id)
    if (!record?.supervise) return
    const language = record.backgroundRoutes?.language ?? (windowLocale() === 'en-US' ? 'en' : 'zh')
    const alerts = nativePathAlerts(item, await scopeFor(snap.record), {
      language, userItemId: user?.id, taskId: record.task?.id, planRevision: record.task?.revision,
    })
    for (const alert of alerts) await ctx.engine?.publishSupervision(id, alert)
  }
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
    generations.set(key, saved)
    if (active(data)) {
      enabled.add(key)
      observer.mark(key)
    } else {
      enabled.delete(key)
      observer.invalidate(key)
    }
    return saved
  })
  ipc.handle('aosk:trace', async (_event, id: unknown) => {
    const key = local(id)
    flush()
    await Promise.all(writes)
    return store.trace(key)
  })
  ipc.handle('aosk:retention', (_event, id, days, revision) => store.retention(local(id), days, revision))
  ipc.handle('aosk:acknowledgements', (_event, id) => store.acknowledgements(local(id)))
  ipc.handle('aosk:acknowledge', (_event, id, key) => store.acknowledge(local(id), key))
  ipc.handle('aosk:export', async (event, id) => {
    const key = local(id)
    if (!await store.load(key)) return null
    const owner = BrowserWindow.fromWebContents(event.sender)
    if (!owner) throw new Error('AOSK export window unavailable')
    const language = windowLocale(owner) === 'en-US' ? 'en' : 'zh'
    const chosen = await dialog.showSaveDialog(owner, {
      title: aoskMessages['aosk.export'][language],
      defaultPath: join(app.getPath('downloads'), 'aosk-' + key + '.json'),
      filters: [{ name: 'JSON', extensions: ['json'] }],
    })
    if (chosen.canceled || !chosen.filePath) return null
    const path = extname(chosen.filePath) ? chosen.filePath : chosen.filePath + '.json'
    flush()
    await Promise.all(writes)
    await store.export(key, path)
    return path
  })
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
    changed(key, revision + 1)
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
    changed(key, saved.revision)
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
      try {
        await corrections.recover(id, async () => { await ctx.engine?.prepare(id) })
      } catch (error) {
        log.warn('无法恢复纠偏回执', { error: String(error) })
      }
    }
  })()
  const first = setTimeout(clean, 60000)
  const maintenance = setInterval(clean, 86400000)
  ctx.hostListeners.add(msg => {
    if (msg.kind !== 'session') return
    void corrections.event(msg.sessionId, msg.event).catch(error => log.warn('写入纠偏回执失败', { error: String(error) }))
    if (msg.event.type === 'status' && msg.event.state === 'idle') tryAutomatic(msg.sessionId)
    if (!enabled.has(msg.sessionId)) return
    if (msg.event.type === 'item_completed' && msg.event.item.kind === 'aosk') return
    if (msg.event.type === 'item_completed' && msg.event.item.kind === 'file_change' && msg.event.item.status === 'completed')
      void reportProtectedWrite(msg.sessionId, msg.event.item).catch(error => log.warn('监理路径检查失败', { error: String(error) }))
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
    model.close()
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
