import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { DotAdapter, EngineHost } from '../src'

const sentAt = '2026-12-10T00:00:00Z'
const target = { id: 'dot', threadId: 'root' }
const requestId = '30eef8df-ca98-4cd7-8c02-6870dc604ed4'
const messageText =
  '\n    FIRST: 星图 🌌\n' +
  Array.from({ length: 2048 }, (_, i) => `航迹 ${i}: 的确要保留完整的 UTF-16 字符串 🙂\n`).join('') +
  '    LAST: 结算 🛰️  \n\t'

function gate() {
  let release!: () => void
  const pending = new Promise<void>(resolve => {
    release = resolve
  })
  return { pending, release }
}

interface WireMessage {
  request_id: string
  idempotency_token: string
  content: { text: string; attachments: { type: 'file'; file_id: string }[] }
}

it.each(['complete-echo', 'lost-post-response'] as const)(
  'Dot %s keeps one exact, ordered send through the EngineHost queue',
  async mode => {
    const root = mkdtempSync(join(tmpdir(), 'dot-transport-'))
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==',
      'base64',
    )
    const names = ['01.png', '02.png', '03.png', '04.txt']
    const bytes = [png, png, png, Buffer.from('synthetic attachment only\n')]
    const uploads: { name: string; bytes: Buffer }[] = []
    const attachmentRefs = names.map(name => ({ type: 'file', file_id: `server-${name}` }))
    const posts: WireMessage[] = []
    const post = gate()
    const historyRead = gate()
    let checkedRoom = false
    let online = true
    let dotHasRead = false
    let putReply = false
    let roomEcho: (WireMessage & { id: string; account_user_id: string; created_at: string }) | undefined
    const uploadPaths = names.map((name, i) => {
      const path = join(root, name)
      writeFileSync(path, bytes[i]!)
      return path
    })
    const request = vi.fn<typeof fetch>(async (input, init) => {
      const url = new URL(String(input))
      const path = url.pathname
      const json = (data: unknown) => Response.json(data)
      if (path.endsWith('/tbo/primary'))
        return json({ selection: { available: true, aeon_id: 'dot', thread_id: 'root', messaging_room_id: 'room' } })
      if (path.endsWith('/tbo/by-thread/root'))
        return json({ id: 'dot', status: 'active', messaging_room_id: 'room', active_root_thread_id: 'root' })
      if (path.endsWith('/messaging/rooms/room'))
        return json({
          id: 'room',
          type: 'DM',
          app_source: 'chatgpt:messaging',
          aeon_id: 'dot',
          members: [{ account_user_id: 'human' }, { account_user_id: 'bot', aeon_id: 'dot' }],
          read_receipts: [
            // The local user's cursor never counts toward the Dot's read receipt.
            { account_user_id: 'human', last_read_at: sentAt },
            ...(dotHasRead ? [{ account_user_id: 'bot', last_read_at: sentAt }] : []),
          ],
        })
      if (path.endsWith('/files') && init?.method === 'POST') {
        const file = (init.body as FormData).get('file') as File
        uploads.push({ name: file.name, bytes: Buffer.from(await file.arrayBuffer()) })
        return json({ id: `server-${file.name}` })
      }
      if (path.endsWith('/messages') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as WireMessage
        posts.push(body)
        roomEcho = { ...body, id: 'sent', account_user_id: 'human', created_at: sentAt }
        await post.pending
        if (mode === 'lost-post-response') {
          online = false
          throw new Error('fixture connection lost after the write')
        }
        // This receipt alone cannot confirm text or all four attachments.
        return json({
          ...roomEcho,
          content: { text: 'preview only', attachments: body.content.attachments.slice(0, 2) },
        })
      }
      if (path.endsWith('/messages')) {
        if (!online) throw new Error('fixture offline')
        if (url.searchParams.get('after') === 'sent') {
          const reply = {
            id: 'reply',
            account_user_id: 'bot',
            created_at: '2026-12-10T00:00:01Z',
            content: { text: 'Fixture response, not proof of model input' },
          }
          return json({ items: putReply ? [reply, reply] : [] })
        }
        checkedRoom = true
        if (mode === 'complete-echo') await historyRead.pending
        return json({ items: roomEcho ? [roomEcho] : [] })
      }
      if (path.endsWith('/v1/threads/root')) return json({ thread: { id: 'root', status: { type: 'idle' } } })
      throw new Error(`Unexpected fixture read: ${path}`)
    })
    const makeHost = () =>
      new EngineHost({
        dataDir: join(root, 'data'),
        emit: () => {},
        adapters: {
          dot: new DotAdapter({
            fetch: request,
            credentials: () => ({ accessToken: 'fake-token', accountId: 'account', accountUserId: 'human' }),
            pollMs: 10,
            retryMs: [1, 1],
          }),
        },
      })
    let host = makeHost()
    try {
      const record = host.createSession({ projectId: host.addProject(root).id, engine: 'dot' })
      const input = {
        text: messageText,
        clientMessageId: requestId,
        files: names.map((name, i) => ({
          id: `local-${i}`,
          name,
          path: uploadPaths[i]!,
          bytes: bytes[i]!.length,
          pathOnly: true,
          text: '',
          lines: 0,
          encoding: 'utf-8' as const,
        })),
      }
      expect(messageText.length).toBeGreaterThan(50_000)
      expect(messageText.length).toBeLessThan(100_000)
      // A local IPC-style enqueue receipt does not mean the server or the model received it.
      await expect(host.send(record.id, { text: ' \n\t　', clientMessageId: 'blank-test' })).rejects.toThrow()
      expect(await host.send(record.id, input)).toEqual({ queueId: requestId, status: 'queued' })
      await vi.waitFor(() => expect(posts).toHaveLength(1))
      const beforeAck = host.open(record.id)
      // Reproduce byte loss without dumping the long message into logs.
      expect(posts[0]!.content.text.length).toBe(messageText.length)
      expect(posts[0]!.content.text === messageText).toBe(true)
      expect(posts[0]).toMatchObject({
        request_id: requestId,
        idempotency_token: requestId,
        content: { attachments: attachmentRefs },
      })
      expect(uploads).toEqual(names.map((name, i) => ({ name, bytes: bytes[i] })))
      expect(beforeAck.queue[0]).toMatchObject({ id: requestId, delivered: false })
      expect(await host.readDotReceipt('fixture', target)).toBeUndefined()
      post.release()

      if (mode === 'lost-post-response') {
        await vi.waitFor(() => {
          const state = host.open(record.id)
          expect(state.state).toBe('idle')
          expect(state.queue[0]).toMatchObject({ id: requestId, status: 'uncertain', delivered: false })
        })
        await host.shutdown()
        host = makeHost()
        expect(host.open(record.id)).toMatchObject({
          queuePaused: true,
          queue: [{ status: 'uncertain', delivered: false }],
        })
        expect(host.open(record.id).queue[0]!.text === messageText).toBe(true)
        expect(host.dotQueuedAttachmentPaths()).toEqual(uploadPaths)
        await expect(host.readDot('fixture', target)).rejects.toThrow()
        online = true
        // Repeating the read-only check after reconnect must never repeat a write.
        for (let read = 0; read < 2; read++) {
          const { history } = await host.readDot('fixture', target)
          expect(history.items).toHaveLength(1)
          expect(history.items[0]!.requestId).toBe(requestId)
          expect(history.items[0]!.text === messageText).toBe(true)
          expect(history.items[0]!.attachments.map(item => item.fileId)).toEqual(
            attachmentRefs.map(file => file.file_id),
          )
        }
        expect(await host.readDotReceipt('fixture', target)).toBeUndefined()
        // Match the deliberate "checked, clear wait without resending" action.
        expect(host.cancelQueued(record.id, requestId) === messageText).toBe(true)
        expect(await host.send(record.id, input)).toMatchObject({ status: 'cancelled' })
      } else {
        // Still unconfirmed after the partial POST response and while the exact room read is pending.
        await vi.waitFor(() => expect(checkedRoom).toBe(true))
        expect(host.open(record.id).queue[0]).toMatchObject({ delivered: false })
        historyRead.release()
        await vi.waitFor(() => expect(host.open(record.id).queue[0]).toMatchObject({ delivered: true }))
        expect(await host.readDotReceipt('fixture', target)).toBeUndefined()
        dotHasRead = true
        expect(await host.readDotReceipt('fixture', target)).toEqual({ readThroughAt: Date.parse(sentAt) })
        putReply = true
        await vi.waitFor(() => {
          const snapshot = host.open(record.id)
          expect(snapshot.queue).toHaveLength(0)
          expect(snapshot.items.filter(item => item.id === 'dot-reply')).toHaveLength(1)
        })
        expect(await host.send(record.id, input)).toMatchObject({ status: 'accepted' })
      }
      expect(posts).toHaveLength(1)
      expect(uploads).toHaveLength(4)
    } finally {
      post.release()
      historyRead.release()
      await host.shutdown()
      rmSync(root, { recursive: true, force: true })
    }
  },
)
