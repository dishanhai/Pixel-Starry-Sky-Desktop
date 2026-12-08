import { watch } from 'node:fs'
import { open } from 'node:fs/promises'
import { join } from 'node:path'
import type { WebContents } from 'electron'
import type { AoskInspectorReading } from '../../shared/types/aosk-inspector'
import type { AppContext } from '../app/context'
import { dataRoot } from '../app/data-dir'
import * as ipc from '../ipc/guard'
import { machineOf } from '../machines/identity'
import { projectAoskInspector } from './aosk-inspector-model'

const FILE = 'aosk.json'
const MAX_BYTES = 4 * 1024 * 1024 + 4096

async function readAosk(dir: string, id: string): Promise<AoskInspectorReading> {
  try {
    const file = await open(join(dir, FILE), 'r')
    try {
      const { size } = await file.stat()
      if (size > MAX_BYTES) return { status: 'unavailable' }
      const buffer = Buffer.alloc(size + 1)
      const { bytesRead } = await file.read(buffer, 0, buffer.length, 0)
      if (bytesRead !== size) return { status: 'unavailable' }
      return projectAoskInspector(JSON.parse(buffer.subarray(0, bytesRead).toString('utf8')), id)
    } finally {
      await file.close()
    }
  } catch (error) {
    return { status: (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'none' : 'unavailable' }
  }
}

export function initAoskInspector(ctx: AppContext) {
  type Group = { readers: Map<WebContents, string>; close(): void; cached(): AoskInspectorReading | undefined }
  const groups = new Map<string, Group>()
  const owners = new WeakMap<WebContents, { id: string; token: string }>()
  const registered = new WeakSet<WebContents>()

  function release(sender: WebContents) {
    const owner = owners.get(sender)
    if (!owner) return
    owners.delete(sender)
    const group = groups.get(owner.id)
    group?.readers.delete(sender)
    if (group && !group.readers.size) {
      group.close()
      groups.delete(owner.id)
    }
  }

  function emit(sender: WebContents, token: string, reading: AoskInspectorReading) {
    if (!sender.isDestroyed()) sender.send('aoskInspector:reading', token, reading)
  }

  ipc.handle('aoskInspector:subscribe', (event, id: unknown, token: unknown, enabled: unknown) => {
    if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(id)
      || typeof token !== 'string' || !/^[a-zA-Z0-9-]{1,64}$/.test(token)) return
    const sender = event.sender
    if (enabled !== true) {
      const owner = owners.get(sender)
      if (owner?.id === id && owner.token === token) release(sender)
      return
    }
    release(sender)
    if (machineOf(id) !== 'local' || !ctx.engine?.executionRecord(id)) {
      emit(sender, token, { status: 'unavailable' })
      return
    }
    if (!registered.has(sender)) {
      registered.add(sender)
      sender.on('did-start-navigation', details => {
        if (details.isMainFrame && !details.isSameDocument) release(sender)
      })
      sender.once('destroyed', () => release(sender))
    }
    let group = groups.get(id)
    if (!group) {
      const dir = join(dataRoot(), 'engine', 'sessions', id)
      const readers = new Map<WebContents, string>()
      let timer: ReturnType<typeof setTimeout> | undefined
      let closed = false
      let generation = 0
      let last: AoskInspectorReading | undefined
      let watcher: ReturnType<typeof watch>
      const close = () => {
        closed = true
        clearTimeout(timer)
        watcher?.close()
      }
      const refresh = async () => {
        const issued = ++generation
        const reading = await readAosk(dir, id)
        if (closed || issued !== generation) return
        if (JSON.stringify(last) !== JSON.stringify(reading)) {
          last = reading
          for (const [target, key] of readers) emit(target, key, reading)
        }
      }
      const schedule = () => {
        generation++
        if (timer) return
        timer = setTimeout(() => { timer = undefined; void refresh() }, 60)
      }
      try {
        watcher = watch(dir, { persistent: false }, (_event, name) => {
          if (!name || name === FILE) schedule()
        })
        watcher.on('error', () => {
          close()
          groups.delete(id)
          for (const [target, key] of readers) emit(target, key, { status: 'unavailable' })
        })
      } catch {
        emit(sender, token, { status: 'unavailable' })
        return
      }
      group = { readers, close, cached: () => last }
      groups.set(id, group)
      void refresh()
    }
    const cached = group.cached()
    if (cached) emit(sender, token, cached)
    group.readers.set(sender, token)
    owners.set(sender, { id, token })
  })
}
