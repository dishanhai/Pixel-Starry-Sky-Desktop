import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { EngineHost } from '@pixelsky/engine'
import type { SessionRecord } from '@pixelsky/protocol'
import { DotChatSessions } from './dot-chat-sessions'

const native = vi.hoisted(() => ({
  createThumbnailFromPath: vi.fn(),
  createFromPath: vi.fn(),
}))
vi.mock('electron', () => ({ nativeImage: native }))

describe('multi-account Dot chats', () => {
  it('recovers a default account whose startup metadata stayed empty, without rewriting a temporary failure', async () => {
    const root = mkdtempSync(join(tmpdir(), 'dot-offline-start-'))
    const accounts = { current: 'default', accounts: [], defaultHidden: false }
    const host = {
      accounts: vi.fn(async () => accounts),
      dotSignedIn: vi
        .fn()
        .mockRejectedValueOnce(new Error('private credential transport detail'))
        .mockResolvedValue(true),
      dotCatalog: vi.fn(async () => [{ id: 'dot', name: 'Nova', threadId: 't', status: 'active' }]),
    }
    try {
      const service = new DotChatSessions(host as unknown as EngineHost, root)
      expect(await service.catalog(true)).toEqual({
        eligible: false,
        retryable: true,
        entries: [],
        errors: ['Dot account verification temporarily unavailable'],
        unread: [],
      })
      expect(existsSync(join(root, 'dot-chats.json'))).toBe(false)
      expect(host.dotCatalog).not.toHaveBeenCalled()
      const restored = await service.catalog(true)
      expect(restored).toMatchObject({ eligible: true, entries: [{ account: 'default', id: 'dot' }], errors: [] })
      expect(restored.retryable).toBeUndefined()
      expect(host.dotSignedIn.mock.calls).toEqual([['default'], ['default']])
      expect(host.dotCatalog).toHaveBeenCalledOnce()
      accounts.defaultHidden = true
      expect(await service.catalog(true)).toEqual({ eligible: false, entries: [], errors: [], unread: [] })
      expect(host.dotSignedIn).toHaveBeenCalledTimes(2)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('marks a network failure retryable while a confirmed catalog denial is not', async () => {
    const root = mkdtempSync(join(tmpdir(), 'dot-offline-catalog-'))
    const host = {
      accounts: async () => ({ accounts: [{ id: 'account', plan: 'plus' }] }),
      dotSignedIn: async () => true,
      dotCatalog: vi
        .fn()
        .mockRejectedValueOnce(new Error('Dot network request failed'))
        .mockRejectedValueOnce(new Error('Dot unavailable')),
    }
    try {
      const service = new DotChatSessions(host as unknown as EngineHost, root)
      expect(await service.catalog(true)).toMatchObject({ eligible: true, retryable: true })
      expect((await service.catalog(true)).retryable).toBeUndefined()
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('loads Plus and Pro, keeps same-name Dots separate, and reopens the saved session', async () => {
    const root = mkdtempSync(join(tmpdir(), 'dot-chats-'))
    const records: SessionRecord[] = []
    const host = {
      accounts: async () => ({
        accounts: [
          { id: 'plus', plan: 'plus', email: 'plus@example.com' },
          { id: 'pro1', plan: 'prolite', email: 'one@example.com' },
          { id: 'pro2', plan: 'promax', email: 'two@example.com' },
        ],
      }),
      dotCatalog: vi.fn(async (id: string) => [
        { id: 'same-id', name: 'Dot', threadId: `${id}-thread`, status: 'active' },
        { id: 'second-id', name: 'Dot', threadId: `${id}-second`, status: 'active' },
      ]),
      dotSignedIn: vi.fn(async () => true),
      sessions: () => records.map(record => ({ record })),
      createSession: vi.fn((opts: Partial<SessionRecord>) => {
        const record = { ...opts, id: `local-${records.length}` } as SessionRecord
        records.push(record)
        return record
      }),
      renameSession: vi.fn(),
      open: (id: string) => ({ record: records.find(r => r.id === id), items: [] }),
      send: vi.fn(),
      readDot: vi.fn(async () => ({
        history: { items: [{ attachments: [{ type: 'file', fileId: 'remote-file' }] }], before: null },
      })),
      dotFileInfo: vi.fn(async () => ({ name: 'sent.png', mime: 'image/png' })),
      downloadDotFile: vi.fn(async () => ({ name: 'file.txt', mime: 'text/plain', data: new Uint8Array([65]) })),
      dotComputerOffer: vi.fn(async () => 'v=0\r\nanswer'),
    }
    try {
      const service = new DotChatSessions(host as unknown as EngineHost, root)
      const catalog = await service.catalog(true)
      expect(catalog.eligible).toBe(true)
      expect(catalog.entries).toHaveLength(6)
      expect(new Set(catalog.entries.map(e => e.key)).size).toBe(6)
      expect(host.dotCatalog).toHaveBeenCalledWith('plus')
      const entry = catalog.entries[4]
      const snapshot = service.snapshot(entry.key)
      expect(snapshot.record.dot).toEqual({ account: 'pro2', id: 'same-id', threadId: 'pro2-thread' })
      // 不建假项目：挂在「对话」下面
      expect(snapshot.record.projectId).toBe('chat')
      const reopened = new DotChatSessions(host as unknown as EngineHost, root)
      expect(reopened.snapshot(entry.key).record.id).toBe(snapshot.record.id)
      expect(host.createSession).toHaveBeenCalledTimes(1)
      await expect(reopened.send(entry.key, snapshot.record.id, 'before refresh')).rejects.toThrow(/temporarily unavailable/)
      await reopened.catalog(true)
      await expect(reopened.send(entry.key, 'other-session', 'hello')).rejects.toThrow(/changed/)
      expect(host.send).not.toHaveBeenCalled()
      await reopened.send(entry.key, snapshot.record.id, 'hello')
      expect(host.send).toHaveBeenCalledWith(snapshot.record.id, 'hello')
      await expect(reopened.download(entry.key, 'remote-file')).rejects.toThrow(/not in this conversation/)
      await expect(reopened.fileInfo(entry.key, 'remote-file')).rejects.toThrow(/not in this conversation/)
      await reopened.read(entry.key, {})
      await expect(reopened.fileInfo(entry.key, 'remote-file')).resolves.toEqual({
        name: 'sent.png',
        mime: 'image/png',
      })
      expect(host.dotFileInfo).toHaveBeenCalledWith('pro2', entry, 'remote-file', undefined)
      await expect(reopened.fileInfo(catalog.entries[0].key, 'remote-file')).rejects.toThrow(/not in this conversation/)
      await reopened.download(entry.key, 'remote-file')
      expect(host.downloadDotFile).toHaveBeenCalledWith('pro2', entry, 'remote-file', undefined)
      await expect(reopened.download(catalog.entries[0].key, 'remote-file')).rejects.toThrow(/not in this conversation/)
      await reopened.computerOffer(entry.key, 'v=0\r\noffer')
      expect(host.dotComputerOffer).toHaveBeenCalledWith('pro2', entry, 'v=0\r\noffer', undefined)
      reopened.release(entry.key)
      await expect(reopened.download(entry.key, 'remote-file')).rejects.toThrow(/not in this conversation/)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
  it('rejects a late overview from a previous Dot thread without registering its files', async () => {
    const root = mkdtempSync(join(tmpdir(), 'dot-stale-overview-'))
    let threadId = 'old-thread'
    let completeRead!: () => void
    const late = {
      history: { items: [], before: null },
      overview: { roomOutputs: [{ fileId: 'old-file' }] },
    }
    const response = new Promise<typeof late>(resolve => {
      completeRead = () => resolve(late)
    })
    const host = {
      accounts: async () => ({ accounts: [{ id: 'account', plan: 'pro' }] }),
      dotSignedIn: async () => true,
      dotCatalog: async () => [{ id: 'dot', name: 'Nova', threadId, status: 'active' }],
      readDot: vi.fn(() => response),
      dotFileInfo: vi.fn(),
    }
    try {
      const service = new DotChatSessions(host as unknown as EngineHost, root)
      const { key } = (await service.catalog(true)).entries[0]
      const read = service.read(key, { overviewOnly: true })
      const rejected = expect(read).rejects.toThrow(/Saved Dot unavailable/)
      threadId = 'new-thread'
      expect((await service.catalog(true)).entries[0]).toMatchObject({ key, threadId })
      completeRead()
      await rejected
      await expect(service.fileInfo(key, 'old-file')).rejects.toThrow(/not in this conversation/)
      expect(host.dotFileInfo).not.toHaveBeenCalled()
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('expires previously registered overview files when the Dot thread changes', async () => {
    const root = mkdtempSync(join(tmpdir(), 'dot-overview-file-scope-'))
    let threadId = 'old-thread'
    const host = {
      accounts: async () => ({ accounts: [{ id: 'account', plan: 'pro' }] }),
      dotSignedIn: async () => true,
      dotCatalog: async () => [{ id: 'dot', name: 'Nova', threadId, status: 'active' }],
      readDot: async () => ({
        history: { items: [], before: null },
        overview: { roomOutputs: [{ fileId: 'file' }] },
      }),
      dotFileInfo: vi.fn(async () => ({ name: 'file.txt', mime: 'text/plain' })),
    }
    try {
      const service = new DotChatSessions(host as unknown as EngineHost, root)
      const { key } = (await service.catalog(true)).entries[0]
      await service.read(key, { overviewOnly: true })
      await expect(service.fileInfo(key, 'file')).resolves.toHaveProperty('name', 'file.txt')
      threadId = 'new-thread'
      await service.catalog(true)
      await expect(service.fileInfo(key, 'file')).rejects.toThrow(/not in this conversation/)
      expect(host.dotFileInfo).toHaveBeenCalledTimes(1)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('keeps a verified room and local session through transient authentication without allowing remote actions', async () => {
    const root = mkdtempSync(join(tmpdir(), 'dot-stale-session-'))
    let record: SessionRecord
    const host = {
      accounts: vi.fn(async () => ({ accounts: [{ id: 'plus', plan: 'plus' }] })),
      dotSignedIn: vi.fn(async () => true),
      dotCatalog: vi.fn(async () => [{ id: 'dot', name: 'Dot', threadId: 't', status: 'active' }]),
      sessions: () => record ? [{ record }] : [],
      createSession: vi.fn((opts: Partial<SessionRecord>) => (record = { ...opts, id: 'local-dot' } as SessionRecord)),
      renameSession: vi.fn(),
      open: () => ({ record }),
      send: vi.fn(),
      readDot: vi.fn(async () => ({ history: { items: [], before: null } })),
      dotComputerOffer: vi.fn(),
    }
    try {
      const service = new DotChatSessions(host as unknown as EngineHost, root)
      const key = (await service.catalog(true)).entries[0]!.key
      const id = service.snapshot(key).record.id
      host.dotSignedIn.mockRejectedValueOnce(new Error('temporary backend error'))
      expect(await service.catalog(true)).toMatchObject({ eligible: true, retryable: true, entries: [{ key, status: 'unavailable' }] })
      expect(service.snapshot(key).record.id).toBe(id)
      await expect(service.send(key, id, 'draft')).rejects.toThrow(/temporarily unavailable/)
      await expect(service.read(key, {})).rejects.toThrow(/temporarily unavailable/)
      await expect(service.computerOffer(key, 'v=0')).rejects.toThrow(/temporarily unavailable/)
      expect(host.send).not.toHaveBeenCalled()
      expect(host.readDot).not.toHaveBeenCalled()
      expect(host.dotComputerOffer).not.toHaveBeenCalled()
      const afterRestart = new DotChatSessions(host as unknown as EngineHost, root)
      host.accounts.mockRejectedValueOnce(new Error('list unavailable'))
      expect(await afterRestart.catalog(true)).toMatchObject({ eligible: true, retryable: true, entries: [{ key, status: 'unavailable' }] })
      expect((await afterRestart.catalog(true)).entries[0]).toMatchObject({ key, status: 'active' })
      expect(afterRestart.snapshot(key).record.id).toBe(id)
      await afterRestart.send(key, id, 'draft')
      expect(host.send).toHaveBeenCalledOnce()
      host.dotSignedIn.mockResolvedValueOnce(false)
      expect((await afterRestart.catalog(true)).entries).toEqual([])
    } finally { rmSync(root, { recursive: true, force: true }) }
  })

  it('respects the server denying Dot access to an eligible Plus account', async () => {
    const root = mkdtempSync(join(tmpdir(), 'dot-plus-'))
    const host = {
      accounts: async () => ({ accounts: [{ id: 'a', plan: 'plus' }] }),
      dotCatalog: vi.fn().mockRejectedValue(new Error('Dot unavailable')),
      dotSignedIn: vi.fn(async () => true),
    }
    try {
      const catalog = await new DotChatSessions(host as unknown as EngineHost, root).catalog(true)
      expect(catalog).toEqual({ eligible: true, entries: [], errors: ['Dot unavailable'], unread: [] })
      expect(host.dotCatalog).toHaveBeenCalledWith('a')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
  it('lists only Pro accounts that are still signed in, and keys do not depend on the email', async () => {
    const root = mkdtempSync(join(tmpdir(), 'dot-signed-'))
    let email = 'old@example.com'
    const host = {
      accounts: async () => ({
        accounts: [
          { id: 'expired', plan: 'pro', email: 'x@example.com', status: 'expired' },
          { id: 'gone', plan: 'pro', email: 'y@example.com', status: 'ok' },
          { id: 'pro', plan: 'pro', email, status: 'ok' },
        ],
      }),
      dotSignedIn: vi.fn(async (id: string) => id !== 'gone'),
      dotCatalog: vi.fn(async () => [{ id: 'dot', name: 'Nova', threadId: 't', status: 'active' }]),
    }
    try {
      const service = new DotChatSessions(host as unknown as EngineHost, root)
      const first = await service.catalog(true)
      expect(first.eligible).toBe(true)
      expect(first.entries.map(e => e.account)).toEqual(['pro'])
      expect(host.dotSignedIn).not.toHaveBeenCalledWith('expired')
      expect(host.dotCatalog).toHaveBeenCalledTimes(1)
      email = 'new@example.com'
      expect((await service.catalog(true)).entries[0].key).toBe(first.entries[0].key)
      host.dotSignedIn.mockResolvedValue(false)
      expect(await service.catalog(true)).toEqual({ eligible: false, entries: [], errors: [], unread: [] })
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

// docs/ui/dot-optimize.md §7 #3、#5
describe('Dot unread messages and dropped files', () => {
  const setup = async () => {
    const root = mkdtempSync(join(tmpdir(), 'dot-unread-'))
    const records: SessionRecord[] = []
    let state = 'idle'
    let clock = 1_000_000
    const delivered = new Set<string>()
    let items = [{ id: 'm1', role: 'assistant', text: 'first', createdAt: 100, attachments: [] }]
    const host = {
      accounts: async () => ({ accounts: [{ id: 'pro', plan: 'pro', email: 'pro@example.com' }] }),
      dotCatalog: async () => [{ id: 'dot', name: 'Nova', threadId: 'thread', status: 'active' }],
      dotSignedIn: async () => true,
      sessions: () => records.map(record => ({ record, state })),
      createSession: (opts: Partial<SessionRecord>) => {
        const record = { ...opts, id: 'local-0' } as SessionRecord
        records.push(record)
        return record
      },
      renameSession: vi.fn(),
      open: (id: string) => ({ record: records.find(r => r.id === id), items: [] }),
      dotQueuedAttachmentPaths: vi.fn<() => string[]>(() => []),
      item: (_id: string, itemId: string) => (delivered.has(itemId) ? { id: itemId } : null),
      readDot: vi.fn(async (_account, _entry, options: { after?: string } = {}) => ({
        history: {
          items: options.after ? items.slice(items.findIndex(row => row.id === options.after) + 1) : items,
          before: null,
          latest: items.at(-1)?.id,
        },
      })),
    }
    const service = new DotChatSessions(host as unknown as EngineHost, root, () => clock)
    const changes: unknown[] = []
    service.onChange = change => changes.push(change)
    const key = (await service.catalog(true)).entries[0].key
    return {
      root,
      host,
      service,
      changes,
      key,
      delivered,
      arrive: (id: string, createdAt: number, text = id) => {
        items = [...items, { id, role: 'assistant', text, createdAt, attachments: [] }]
      },
      later: (ms: number) => (clock += ms),
      busy: (on: boolean) => (state = on ? 'running' : 'idle'),
    }
  }

  it('returns a bounded local picker preview even when the OS thumbnailer fails', async () => {
    const t = await setup()
    try {
      const path = join(t.root, 'preview.webp')
      writeFileSync(path, 'placeholder')
      const resized = { isEmpty: () => false, toPNG: () => Buffer.from('preview') }
      const resize = vi.fn(() => resized)
      native.createThumbnailFromPath.mockRejectedValueOnce(new Error('No thumbnail provider'))
      native.createFromPath.mockReturnValueOnce({
        isEmpty: () => false,
        getSize: () => ({ width: 800, height: 600 }),
        resize,
      })
      expect(await t.service.pickFiles(t.key, [path], true)).toEqual([
        expect.objectContaining({ name: 'preview.webp', previewPng: Buffer.from('preview').toString('base64') }),
      ])
      expect(resize).toHaveBeenCalledWith({ width: 400 })
    } finally {
      rmSync(t.root, { recursive: true, force: true })
    }
  })

  it('previews original selected image bytes without resolving arbitrary paths or mislabeled data', async () => {
    const t = await setup()
    try {
      const image = join(t.root, 'original.png')
      const fake = join(t.root, 'not-image.png')
      const bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3])
      writeFileSync(image, bytes)
      writeFileSync(fake, 'not an image')
      const [valid, invalid] = await t.service.pickFiles(t.key, [image, fake])
      await expect(t.service.previewSelectedImage(t.key, valid.id)).resolves.toEqual({
        name: 'original.png',
        mime: 'image/png',
        dataBase64: bytes.toString('base64'),
      })
      await expect(t.service.previewSelectedImage(t.key, image)).rejects.toThrow('select it again')
      await expect(t.service.previewSelectedImage(t.key, invalid.id)).rejects.toThrow('image unavailable')
    } finally {
      rmSync(t.root, { recursive: true, force: true })
    }
  })

  it('background check: only Dots opened here, not while replying or just read; a newer Dot message becomes unread once', async () => {
    const t = await setup()
    try {
      // 没在应用里打开过：不查
      await t.service.poll()
      expect(t.host.readDot).not.toHaveBeenCalled()
      t.service.snapshot(t.key)
      // 第一次读是基线：不算未读
      await t.service.poll()
      expect(t.host.readDot).toHaveBeenCalledTimes(1)
      expect(t.changes).toEqual([])
      // 刚读过、正在回复：跳过
      t.arrive('m2', 200, 'second message')
      await t.service.poll()
      t.later(60_000)
      t.busy(true)
      await t.service.poll()
      expect(t.host.readDot).toHaveBeenCalledTimes(1)
      t.busy(false)
      await t.service.poll()
      expect(t.changes).toEqual([
        {
          unread: [t.key],
          notice: { key: t.key, sessionId: 'local-0', name: 'Nova', messageId: 'm2', preview: 'second message' },
        },
      ])
      expect((await t.service.catalog()).unread).toEqual([t.key])
      // 同一条不重复报
      t.later(60_000)
      await t.service.poll()
      expect(t.changes).toHaveLength(1)
    } finally {
      rmSync(t.root, { recursive: true, force: true })
    }
  })

  it('clears unread on an empty incremental read when the room is already caught up', async () => {
    const t = await setup()
    try {
      t.service.snapshot(t.key)
      await t.service.read(t.key, {})
      t.arrive('m2', 200)
      await t.service.read(t.key, { after: 'm1' })
      expect((await t.service.catalog()).unread).toEqual([t.key])
      await t.service.read(t.key, { after: 'm2', seen: true })
      expect((await t.service.catalog()).unread).toEqual([])
      await t.service.read(t.key, {})
      expect(t.changes.at(-1)).toEqual({ unread: [] })
    } finally {
      rmSync(t.root, { recursive: true, force: true })
    }
  })

  it('does not mark a reply discovered during an older foreground read as seen', async () => {
    const t = await setup()
    try {
      await t.service.read(t.key, { seen: true })
      t.arrive('m2', 200)
      await t.service.read(t.key, { after: 'm1' })
      type Result = Awaited<ReturnType<typeof t.host.readDot>>
      let finish!: (result: Result) => void
      const inFlight = new Promise<Result>(resolve => {
        finish = resolve
      })
      t.host.readDot.mockReturnValueOnce(inFlight)
      const foreground = t.service.read(t.key, { after: 'm2', seen: true })
      t.arrive('m3', 300)
      await t.service.read(t.key, { after: 'm2' })
      finish({ history: { items: [], before: null, latest: 'm2' } })
      await foreground
      expect((await t.service.catalog()).unread).toEqual([t.key])
      await t.service.read(t.key, { after: 'm2', seen: true })
      expect((await t.service.catalog()).unread).toEqual([])
    } finally {
      rmSync(t.root, { recursive: true, force: true })
    }
  })

  it('a reply already delivered in a turn only marks unread (no notice); reading while looking clears it and is remembered', async () => {
    const t = await setup()
    try {
      t.service.snapshot(t.key)
      await t.service.read(t.key, {})
      t.arrive('m2', 200)
      t.delivered.add('dot-m2')
      await t.service.read(t.key, {})
      expect(t.changes).toEqual([{ unread: [t.key] }])
      await t.service.read(t.key, { seen: true })
      expect(t.changes.at(-1)).toEqual({ unread: [] })
      // 存了盘：重启后同一条不算未读，更新的才算
      const reopened = new DotChatSessions(t.host as unknown as EngineHost, t.root)
      const again: unknown[] = []
      reopened.onChange = change => again.push(change)
      await reopened.catalog(true)
      await reopened.read(t.key, {})
      expect(again).toEqual([])
      t.arrive('m3', 300)
      await reopened.read(t.key, {})
      expect(again).toMatchObject([{ unread: [t.key], notice: { messageId: 'm3' } }])
      // 翻更早的记录不动未读
      await reopened.read(t.key, { before: 'cursor' })
      expect(again).toHaveLength(1)
    } finally {
      rmSync(t.root, { recursive: true, force: true })
    }
  })

  it('dropped files: paths are registered as is, pasted content is written under dot-uploads and removed on release', async () => {
    const t = await setup()
    try {
      const real = join(t.root, 'note.txt')
      writeFileSync(real, 'hello')
      const added = await t.service.addFiles(t.key, [
        { path: real },
        { name: '..\\..\\evil:name.png', dataBase64: Buffer.from('png').toString('base64') },
      ])
      expect(added.map(f => [f.name, f.bytes])).toEqual([
        ['note.txt', 5],
        ['evil name.png', 3],
      ])
      const uploads = join(t.root, 'dot-uploads')
      expect(readdirSync(uploads)).toHaveLength(1)
      await expect(t.service.addFiles(t.key, [{ name: 'orphan.png', dataBase64: 'eA==' }, { nope: 1 }]))
        .rejects.toThrow('Invalid Dot file drop')
      expect(readdirSync(uploads)).toHaveLength(1)
      await expect(t.service.addFiles(t.key, [{ path: 'relative.txt' }])).rejects.toThrow('Invalid Dot file drop')
      await expect(t.service.addFiles(t.key, [{ nope: 1 }])).rejects.toThrow('Invalid Dot file drop')
      await expect(t.service.addFiles(t.key, [])).rejects.toThrow('Invalid Dot file drop')
      t.service.release(t.key)
      await vi.waitFor(() => expect(readdirSync(uploads)).toHaveLength(0))
      // Dot 忙时发的消息还排着（docs/ui/dot-optimize.md §9）：关窗口不删它带的粘贴文件，别的照删
      t.service.snapshot(t.key)
      await t.service.addFiles(t.key, [{ name: 'queued.png', dataBase64: Buffer.from('q').toString('base64') }])
      const queuedPath = join(uploads, readdirSync(uploads)[0]!, 'queued.png')
      await t.service.addFiles(t.key, [{ name: 'other.png', dataBase64: Buffer.from('o').toString('base64') }])
      expect(readdirSync(uploads)).toHaveLength(2)
      t.host.dotQueuedAttachmentPaths.mockReturnValue([queuedPath])
      t.service.release(t.key)
      await vi.waitFor(() => expect(readdirSync(uploads)).toHaveLength(1))
      expect(existsSync(queuedPath)).toBe(true)
      // Leave a second, unreferenced paste behind as if the window closed on a crash.
      await t.service.addFiles(t.key, [{ name: 'abandoned.png', dataBase64: 'eA==' }])
      expect(readdirSync(uploads)).toHaveLength(2)
      new DotChatSessions(t.host as unknown as EngineHost, t.root)
      expect(existsSync(queuedPath)).toBe(true)
      expect(readdirSync(uploads)).toHaveLength(1)
      t.host.dotQueuedAttachmentPaths.mockImplementationOnce(() => { throw new Error('queue unreadable') })
      new DotChatSessions(t.host as unknown as EngineHost, t.root)
      expect(existsSync(queuedPath)).toBe(true)
      t.host.dotQueuedAttachmentPaths.mockReturnValue([])
      new DotChatSessions(t.host as unknown as EngineHost, t.root)
      expect(readdirSync(uploads)).toHaveLength(0)
    } finally {
      rmSync(t.root, { recursive: true, force: true })
    }
  })
})
