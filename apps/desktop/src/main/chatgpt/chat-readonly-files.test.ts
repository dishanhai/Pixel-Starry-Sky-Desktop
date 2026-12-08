import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import { createChatReadOnlyFiles, readSelectedChatFiles } from './chat-readonly-files'

const picker = vi.hoisted(() => vi.fn())
vi.mock('electron', () => ({
  BrowserWindow: { fromWebContents: () => ({}) },
  dialog: { showOpenDialog: picker },
}))

describe('native chat read-only attachment selection', () => {
  let dir: string
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'pixelsky-chat-file-test-'))
    picker.mockReset()
  })
  afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

  async function file(name: string, text: string | Buffer) {
    const path = join(dir, name)
    await writeFile(path, text)
    return path
  }

  function sender(id: number) {
    let closed: (() => void) | undefined
    const webContents = { id, once: (_: string, fn: () => void) => { closed = fn }, isDestroyed: () => false }
    return { webContents: webContents as unknown as WebContents, destroy: () => closed?.() }
  }

  it('exposes a snapshot only to the selecting window and clears it on destruction', async () => {
    picker.mockResolvedValueOnce({ canceled: false, filePaths: [await file('main.ts', 'const result = "hello"')] })
    const files = createChatReadOnlyFiles()
    const owner = sender(21)
    const picked = await files.pick(owner.webContents)
    expect(picked).toMatchObject({ names: ['main.ts'] })
    expect(JSON.stringify(picked)).not.toContain(dir)
    expect(JSON.stringify(picked)).not.toContain('hello')
    expect(files.context(21, picked!.id)).toContain('const result')
    expect(files.context(21, picked!.id)).not.toContain(dir)
    expect(() => files.context(22, picked!.id)).toThrow('Select')
    owner.destroy()
    expect(() => files.context(21, picked!.id)).toThrow('Select')
  })

  it('takes dropped paths without opening the picker and preserves the draft on a rejected replacement', async () => {
    const files = createChatReadOnlyFiles()
    const owner = sender(31)
    const paths = [await file('notes.md', 'first document'), await file('source.ts', 'const answer = 42')]
    const dropped = await files.pick(owner.webContents, paths)

    expect(picker).not.toHaveBeenCalled()
    expect(dropped).toMatchObject({ names: ['notes.md', 'source.ts'] })
    expect(JSON.stringify(dropped)).not.toContain(dir)
    expect(files.context(31, dropped!.id)).toContain('const answer = 42')
    expect(() => files.context(32, dropped!.id)).toThrow('Select')
    await expect(files.pick(owner.webContents, ['', paths[0]])).rejects.toThrow('explicitly selected')
    await expect(files.pick(owner.webContents, [null])).rejects.toThrow('explicitly selected')
    await expect(files.pick(owner.webContents, [await file('scan.png', Buffer.from([255]))])).rejects.toThrow()
    expect(files.context(31, dropped!.id)).toContain('first document')

    const replacement = await files.pick(owner.webContents, [paths[1]])
    expect(() => files.context(31, dropped!.id)).toThrow('Select')
    expect(files.context(31, replacement!.id)).not.toContain('first document')
  })

  it('ignores selections pending during account clear', async () => {
    const path = await file('source.py', 'print("ready")')
    let choose!: (selection: unknown) => void
    picker.mockImplementationOnce(() => new Promise(resolve => { choose = resolve }))
    const files = createChatReadOnlyFiles()
    const owner = sender(1)
    const response = files.pick(owner.webContents)
    files.clear()
    choose({ canceled: false, filePaths: [path] })
    await expect(response).resolves.toBeNull()
  })

  it('rejects credential inputs, oversized files, binary content and pathless requests', async () => {
    const keyMaterial = ['-----BEGIN', 'PRIVATE KEY-----'].join(' ')
    for (const path of [
      'relative.ts',
      await file('.env.txt', 'TEXT'),
      await file('auth.json', '{}'),
      await file('fake.txt', keyMaterial),
      await file('binary.txt', Buffer.from([255])),
      await file('binary-zero.txt', Buffer.from([0])),
      await file('large.ts', 'a'.repeat(16_001)),
    ]) await expect(readSelectedChatFiles([path])).rejects.toThrow()
    const paths = await Promise.all(['a.ts', 'b.ts', 'c.ts'].map(name => file(name, '.'.repeat(12_000))))
    await expect(readSelectedChatFiles(paths)).rejects.toThrow('combined')
    await expect(readSelectedChatFiles(Array(5).fill(paths[0]))).rejects.toThrow('at most 4')
  })
})
