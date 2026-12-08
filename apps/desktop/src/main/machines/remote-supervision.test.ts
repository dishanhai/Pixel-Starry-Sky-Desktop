import { randomUUID } from 'node:crypto'
import { EventEmitter, once } from 'node:events'
import { mkdir, mkdtemp, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { ENGINES, type EngineAdapter } from '@pixelsky/engine'
import type { HostEvent, Item, OpenedSession, ProjectRecord, SessionRecord } from '@pixelsky/protocol'
import { expect, it } from 'vitest'
import { createRemoteRuntime } from './remote-runtime'
import { RpcPeer } from './rpc'

it.each([true, false])('delivers remote L3 writes only on the interactive helper (enabled=%s)', async enabled => {
  const root = await mkdtemp(join(tmpdir(), 'pixelsky-remote-supervision-'))
  const workspace = join(root, 'workspace')
  const protectedDir = join(root, '.ssh')
  const sourceId = randomUUID()
  const change: Extract<Item, { kind: 'file_change' }> = {
    id: sourceId,
    kind: 'file_change',
    status: 'completed',
    cwd: workspace,
    changes: [{ path: 'linked/config', kind: 'update', diff: '', added: 1, removed: 0 }],
  }
  const adapter: EngineAdapter = {
    info: async () => ({ ...ENGINES.claude, status: 'ready', path: 'test', version: 'test', message: null }),
    createSession: ctx => ({
      send(_text, turnId) {
        ctx.emit({ type: 'item_started', item: { ...change, status: 'running' } })
        ctx.emit({ type: 'item_completed', item: { ...change, id: 'failed', status: 'failed' } })
        ctx.emit({
          type: 'item_completed',
          item: { ...change, id: 'safe', changes: [{ ...change.changes[0], path: 'ordinary.md' }] },
        })
        ctx.emit({ type: 'item_completed', item: change })
        ctx.emit({ type: 'item_completed', item: change })
        ctx.emit({ type: 'turn_completed', turnId, outcome: 'completed', error: null })
      },
      async interrupt() {},
      answer() {},
      async update() {},
      async close() {},
    }),
  }
  const toHost = new PassThrough(),
    toDesktop = new PassThrough()
  const desktop = new RpcPeer(toDesktop, toHost)
  let runtime: Awaited<ReturnType<typeof createRemoteRuntime>> | undefined
  const helper = new RpcPeer(toHost, toDesktop, (method, args) => runtime!.call(method, args))
  const live: Extract<HostEvent, { kind: 'session' }>[] = []
  const turns = new EventEmitter()
  desktop.handle('engine:event', value => {
    const event = value as HostEvent
    if (event.kind !== 'session') return
    live.push(event)
    if (event.event.type === 'turn_completed') turns.emit(event.sessionId, event.event)
  })
  const open = () =>
    createRemoteRuntime(
      helper,
      join(root, 'data'),
      { adapters: { claude: adapter } },
      enabled ? { language: 'en' } : undefined,
    )
  try {
    await mkdir(workspace)
    await mkdir(protectedDir)
    await symlink(protectedDir, join(workspace, 'linked'), 'junction')
    runtime = await open()
    const project = await desktop.call<ProjectRecord>('engine:addProject', [workspace])
    const session = () =>
      desktop.call<SessionRecord>('engine:createSession', [{ projectId: project.id, engine: 'claude' }])
    const active = await session(),
      other = await session()
    const userId = randomUUID()
    const [[completed]] = await Promise.all([
      once(turns, active.id, { signal: AbortSignal.timeout(15_000) }),
      desktop.call('engine:send', [active.id, { text: 'write fixture', clientMessageId: userId }]),
    ])
    expect(completed).toMatchObject({ outcome: 'completed', error: null })
    await runtime.close()
    runtime = undefined
    const warnings = live.filter(row => row.event.type === 'item_completed' && row.event.item.kind === 'aosk')
    expect(warnings).toHaveLength(enabled ? 1 : 0)
    if (enabled) {
      const evidence = live.find(row => row.event.type === 'item_completed' && row.event.item.id === sourceId)!
      expect(warnings[0].seq).toBeGreaterThan(evidence.seq)
      expect(warnings[0]).toMatchObject({
        sessionId: active.id,
        event: {
          item: {
            kind: 'aosk',
            role: 'rule',
            level: 3,
            evidenceIds: [sourceId],
            userItemId: userId,
            text: expect.stringContaining('.ssh'),
          },
        },
      })
    }
    runtime = await open()
    const reopened = (id: string) => desktop.call<OpenedSession>('engine:openSession', [id])
    const items = (await reopened(active.id)).snapshot.items
    expect(items.filter(item => item.kind === 'aosk')).toHaveLength(enabled ? 1 : 0)
    expect(items.filter(item => item.id === sourceId)).toHaveLength(1)
    expect((await reopened(other.id)).snapshot.items).toEqual([])
  } finally {
    await runtime?.close()
    desktop.close()
    helper.close()
    await rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 })
  }
}, 30_000)
