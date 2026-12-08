import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ApprovalDecision, EngineCatalog, EngineInfo, ImageAttachment, SessionSettings, TurnOutcome } from '@pixelsky/protocol'
import { AcpConnection, type AcpMessage } from '../acp/connection'
import type { EngineAdapter, EngineSession, Launcher, SessionContext } from '../adapter'
import { AgyTranslator, agyTurnUsage } from '../antigravity/translate'
import type { ChatSeed } from '../chat-log'
import { engineEnv, systemProxyEnv } from '../env'
import { findOnPath, IS_WINDOWS, isFile, resolveCommand, run, warmPath } from '../exec'
import { engineBase } from '../registry'

const obj = (value: unknown): AcpMessage =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as AcpMessage : {}
const str = (value: unknown): string => typeof value === 'string' ? value : ''
const list = (value: unknown): AcpMessage[] => Array.isArray(value) ? value.map(obj) : []
const cancelled = { outcome: { outcome: 'cancelled' } }
const CATALOG_EMPTY: EngineCatalog = { outputStyles: [], currentOutputStyle: null, models: [] }

export function openCodeCatalog(output: string): EngineCatalog {
  const ids = [...new Set(output.split(/\r?\n/).map(line => line.trim())
    .filter(line => /^[\w.-]+\/[\w.:-]+(?:\/[\w.:-]+)*$/.test(line)))]
  return {
    ...CATALOG_EMPTY,
    models: ids.map(id => ({ id, label: id, efforts: [], defaultEffort: null, inputModalities: [], isDefault: false })),
  }
}

interface OpenCodeOptions {
  overridePath?: () => string | null
  extraEnv?: () => Record<string, string>
  systemProxy?: () => string | null
}

export class OpenCodeAdapter implements EngineAdapter {
  readonly enginePicksSessionId = true
  private detected: Promise<{ info: EngineInfo; launcher: Launcher | null }> | null = null
  private models: Promise<EngineCatalog> | null = null
  private launcher: Launcher | null = null

  constructor(private readonly opts: OpenCodeOptions = {}) {}

  private env(): NodeJS.ProcessEnv {
    const base = engineEnv(process.env)
    const extra = this.opts.extraEnv?.() ?? {}
    return { ...base, ...extra, ...systemProxyEnv(base, extra, this.opts.systemProxy?.() ?? null) }
  }

  checkLaunch(command: string | null): void {
    if (command && !resolveCommand(command, this.env()).ok) throw new Error('Select an executable OpenCode CLI')
  }

  private async detect() {
    const env = this.env()
    const configured = this.opts.overridePath?.() ?? null
    const base = { ...engineBase('opencode'), launch: configured ? 'custom' as const : 'stock' as const }
    await warmPath(env)
    const resolved = configured ? resolveCommand(configured, env) : null
    const win = env.APPDATA ?? join(homedir(), 'AppData', 'Roaming')
    const candidates = IS_WINDOWS
      ? [
          join(win, 'npm', 'node_modules', '@opencode', 'cli', 'bin', 'opencode.exe'),
          join(win, 'npm', 'node_modules', 'opencode-ai', 'node_modules', 'opencode-windows-x64', 'bin', 'opencode.exe'),
          join(env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'Microsoft', 'WinGet', 'Links', 'opencode.exe'),
        ]
      : [join(homedir(), '.opencode', 'bin', 'opencode'), join(homedir(), '.local', 'bin', 'opencode')]
    const path = resolved
      ? resolved.ok ? resolved.path : null
      : findOnPath(IS_WINDOWS ? 'opencode.exe' : 'opencode', env) ?? candidates.find(isFile) ?? null
    if (!path) return {
      info: { ...base, status: 'missing' as const, path: null, version: null, message: 'Install the OpenCode CLI and add it to PATH, or select its executable in Settings.' },
      launcher: null,
    }
    const launcher = { command: path, args: [] }
    const output = await run(launcher, ['--version'], { ...env, OPENCODE_DISABLE_AUTOUPDATE: 'true' }, 10_000)
    const version = output.stdout.match(/\d+\.\d+\.\d+/)?.[0] ?? null
    return {
      info: { ...base, status: version && output.ok ? 'ready' as const : 'error' as const, path, version,
        message: version && output.ok ? null : 'Could not start the OpenCode CLI.' },
      launcher: version && output.ok ? launcher : null,
    }
  }

  async info(force = false): Promise<EngineInfo> {
    if (force) this.models = null
    if (!this.detected || force) this.detected = this.detect()
    const state = await this.detected
    this.launcher = state.launcher
    return state.info
  }

  async catalog(force = false): Promise<EngineCatalog> {
    const info = await this.info(force)
    const launcher = this.launcher
    if (!launcher) return CATALOG_EMPTY
    return this.models ??= this.readCatalog(launcher, info.version).catch(error => {
      this.models = null
      info.launchError = error instanceof Error ? error.message : 'Could not read the OpenCode model catalog.'
      return CATALOG_EMPTY
    })
  }

  private async readCatalog(launcher: Launcher, version: string | null): Promise<EngineCatalog> {
    const cwd = await mkdtemp(join(tmpdir(), 'pixelsky-opencode-catalog-'))
    try {
      // Unlike ACP session/new, this command never creates a conversation in the real OpenCode history.
      const args = ['models', ...(Number(version?.split('.')[0]) >= 2 ? ['--standalone'] : [])]
      const result = await run(launcher, args, { ...this.env(), OPENCODE_DISABLE_AUTOUPDATE: 'true' }, 25_000, { cwd })
      if (!result.ok) throw new Error('Could not read the OpenCode model catalog.')
      return openCodeCatalog(result.stdout)
    } finally {
      await rm(cwd, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  createSession(ctx: SessionContext): EngineSession {
    if (!this.launcher) throw new Error('OpenCode CLI is unavailable.')
    return new OpenCodeSession(this.launcher, { ...this.env(), OPENCODE_DISABLE_AUTOUPDATE: 'true' }, ctx)
  }
}

export class OpenCodeSession implements EngineSession {
  private conn: AcpConnection | null = null
  private sessionId: string | null = null
  private readonly translator: AgyTranslator
  private active: { id: string; started: number; sent: boolean; stopping: boolean } | null = null
  private closed = false
  private settings: SessionSettings
  private selectedModel: string | null = null
  private modelConfigId: string | null = null
  private readonly approvals = new Map<string, { allow: string; deny: string; resolve(value: unknown): void }>()

  constructor(private readonly launcher: Launcher, private readonly env: NodeJS.ProcessEnv, private readonly ctx: SessionContext) {
    this.translator = new AgyTranslator(event => ctx.emit(event), ctx.record().cwd)
    this.settings = { ...ctx.record() }
  }

  private async open(): Promise<void> {
    if (this.closed) throw new Error('OpenCode session is closed.')
    if (this.settings.permissionMode !== 'ask')
      throw new Error('OpenCode currently supports only its native permission rules with interactive approvals.')
    if (this.settings.platform || this.settings.provider)
      throw new Error('OpenCode uses its own configured provider; select the OpenCode channel instead.')
    if (this.conn && this.sessionId) return
    const { cwd, engineSessionId } = this.ctx.record()
    const conn = new AcpConnection(this.launcher, ['acp'], cwd, this.env, {
      notification: (method, params) => {
        if (method === 'session/update' && this.active?.sent && params.sessionId === this.sessionId) {
          this.translator.update(obj(params.update))
        }
      },
      request: (method, params) => method === 'session/request_permission' ? this.permission(params) : undefined,
    })
    this.conn = conn
    try {
      const info = await conn.initialize()
      const request = { cwd, mcpServers: [] }
      let result: AcpMessage
      if (engineSessionId) {
        if (!info.resume && !info.loadSession) throw new Error('This OpenCode CLI cannot resume the existing conversation.')
        result = await conn.request(info.resume ? 'session/resume' : 'session/load', { ...request, sessionId: engineSessionId }, 120_000)
      } else {
        result = await conn.request('session/new', request)
      }
      if (this.conn !== conn) throw new Error('OpenCode session initialization was interrupted.')
      const id = str(result.sessionId) || engineSessionId
      if (!id) throw new Error('OpenCode returned no session ID.')
      this.sessionId = id
      if (!engineSessionId) this.ctx.setEngineSessionId(id)
      const cfg = list(result.configOptions).find(option => option.id === 'model' || option.category === 'model')
      this.modelConfigId = str(cfg?.id) || null
      this.selectedModel = str(cfg?.currentValue) || str(obj(result.models).currentModelId) || null
    } catch (error) {
      if (this.conn === conn) this.conn = null
      await conn.close()
      throw error
    }
  }

  private permission(params: AcpMessage): Promise<unknown> {
    const call = obj(params.toolCall)
    if (!this.active?.sent || this.active.stopping || params.sessionId !== this.sessionId || !str(call.toolCallId))
      return Promise.resolve(cancelled)
    const options = list(params.options)
    const allow = str(options.find(o => o.kind === 'allow_once')?.optionId)
    const deny = str(options.find(o => o.kind === 'reject_once')?.optionId)
    if (!allow) return Promise.resolve(cancelled)
    const id = randomUUID()
    const request = this.translator.approval(id, params)
    return new Promise(resolve => {
      this.approvals.set(id, { allow, deny, resolve })
      this.ctx.emit({ type: 'approval_request', request: { ...request, alwaysScopes: [], canAllowAll: false } })
    })
  }

  answer(requestId: string, decision: ApprovalDecision): void {
    const request = this.approvals.get(requestId)
    if (!request) return
    this.approvals.delete(requestId)
    const optionId = decision.type === 'allow' ? request.allow : request.deny
    request.resolve(optionId ? { outcome: { outcome: 'selected', optionId } } : cancelled)
    this.ctx.emit({ type: 'approval_resolved', requestId })
  }

  private clearApprovals(): void {
    for (const [id, req] of this.approvals) {
      req.resolve(cancelled)
      this.ctx.emit({ type: 'approval_resolved', requestId: id })
    }
    this.approvals.clear()
  }

  send(text: string, turnId: string, _userItemId: string, images: ImageAttachment[] = [], seed?: ChatSeed, handoffImages: ImageAttachment[] = []): void {
    const active = { id: turnId, started: Date.now(), sent: false, stopping: false }
    this.active = active
    void this.prompt(active, text, images, seed, handoffImages)
  }

  private async prompt(active: NonNullable<OpenCodeSession['active']>, text: string, images: ImageAttachment[], seed?: ChatSeed, handoffImages: ImageAttachment[] = []): Promise<void> {
    try {
      await this.open()
      const conn = this.conn
      const sessionId = this.sessionId
      if (!conn || !sessionId || this.active !== active || active.stopping) return
      const model = this.settings.model
      if (model && model !== this.selectedModel) {
        if (this.modelConfigId)
          await conn.request('session/set_config_option', { sessionId, configId: this.modelConfigId, value: model })
        else
          await conn.request('session/set_model', { sessionId, modelId: model })
        this.selectedModel = model
      }
      if (this.active !== active || active.stopping) return
      const allImages = [...(seed?.fallbackImages ?? []), ...handoffImages, ...images]
      if (allImages.length && !conn.agent?.image) throw new Error('This OpenCode agent does not support images.')
      const prompt = [
        { type: 'text', text: seed?.fallback ? `${seed.fallback}\n\n${text}` : text },
        ...allImages.map(i => ({ type: 'image', mimeType: i.mediaType, data: i.dataBase64 })),
      ]
      active.sent = true
      const result = await conn.request('session/prompt', { sessionId, prompt }, 24 * 60 * 60_000)
      if (this.active !== active) return
      const outcome = active.stopping || result.stopReason === 'cancelled' ? 'interrupted' : 'completed'
      this.finish(outcome, null, result.usage)
    } catch (error) {
      if (this.active !== active) return
      this.finish(active.stopping ? 'interrupted' : 'failed',
        active.stopping ? null : error instanceof Error ? error.message : 'OpenCode request failed.')
      // Reconnect to the original native conversation on the next turn, never silently create a new one.
      const conn = this.conn
      this.conn = null
      this.sessionId = null
      await conn?.close().catch(() => undefined)
    }
  }

  private finish(outcome: TurnOutcome, error: string | null, rawUsage?: unknown): void {
    const active = this.active
    if (!active) return
    this.active = null
    this.clearApprovals()
    this.translator.finish(outcome)
    if (error) this.ctx.emit({
      type: 'item_completed', item: { kind: 'notice', id: `opencode-error-${active.id}`, level: 'error', text: error, detail: null },
    })
    const reported = obj(rawUsage)
    const usage = typeof reported.inputTokens === 'number' && typeof reported.outputTokens === 'number'
      ? agyTurnUsage(reported, this.selectedModel ?? 'opencode', Date.now() - active.started) : undefined
    this.ctx.emit({ type: 'turn_completed', turnId: active.id, outcome, error, ...(usage ? { usage } : {}) })
  }

  async interrupt(): Promise<void> {
    const active = this.active
    const conn = this.conn
    if (!active) return
    active.stopping = true
    this.clearApprovals()
    if (active.sent && conn && this.sessionId) {
      const sessionId = this.sessionId
      conn.notify('session/cancel', { sessionId })
      const timer = setTimeout(() => {
        if (this.active !== active || this.conn !== conn) return
        this.conn = null
        this.sessionId = null
        void conn.close()
        this.finish('interrupted', null)
      }, 3_000)
      timer.unref()
    } else {
      this.conn = null
      this.sessionId = null
      this.finish('interrupted', null)
      await conn?.close()
    }
  }

  async update(patch: Partial<SessionSettings>): Promise<void> {
    if (patch.permissionMode && patch.permissionMode !== 'ask')
      throw new Error('This permission mode is not supported by OpenCode.')
    this.settings = { ...this.settings, ...patch }
  }

  async close(): Promise<void> {
    this.closed = true
    const conn = this.conn
    this.conn = null
    this.sessionId = null
    this.finish('interrupted', null)
    await conn?.close()
  }
}
