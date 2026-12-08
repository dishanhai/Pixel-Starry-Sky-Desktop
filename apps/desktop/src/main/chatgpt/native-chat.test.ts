import { afterEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { chatInput, chatStream, initNativeChat, listedModels } from './native-chat'
import { nativeChatModels } from '../../shared/types/native-chat'
import type { NativeChatRequest } from '../../shared/types/native-chat'

const handlers = vi.hoisted(() => new Map<string, (event: unknown, input?: unknown) => unknown>())
vi.mock('../ipc/guard', () => ({ handle: (name: string, fn: (event: unknown, input?: unknown) => unknown) => handlers.set(name, fn) }))
vi.mock('./chat-readonly-files', () => ({
  createChatReadOnlyFiles: () => ({
    pick: async () => ({ id: 'selected-file', names: ['example.ts'] }),
    context: (owner: number, id: unknown) => {
      if (owner !== 4 || id !== 'selected-file') throw Error('Select the read-only files again.')
      return 'Read-only reference: service fixture'
    },
    clear: vi.fn(),
  }),
}))
vi.mock('./authorization', () => ({
  API: 'https://api.openai.com/v1',
  accessToken: async () => 'test-only',
  loadConnection: async () => ({ subject: 'fixture-user', clientId: 'oaiapp_test' }),
  disconnect: vi.fn(), signIn: vi.fn(),
}))

function events(...events: object[]) {
  return events.map(event => 'data: ' + JSON.stringify(event) + '\r\n\r\n').join('')
}
const delta = (text: string) => ({ type: 'response.output_text.delta', delta: text })
const end = { type: 'response.completed' }

afterEach(() => { vi.unstubAllGlobals(); handlers.clear() })

describe('native ChatGPT Chat', () => {
  it('keeps only account-visible model choices', () => {
    expect(listedModels({ models: [
      { slug: 'a', display_name: 'A', visibility: 'list' },
      { slug: 'b', display_name: 'B', visibility: 'hidden' },
    ] })).toEqual([{ id: 'a', name: 'A' }])
  })

  it('keeps Chat Instant separate from authorized Codex models', () => {
    const catalog = ['gpt-6.2-astra', 'gpt-6.2-sol', 'chat-latest', 'gpt-6.2-chat', 'other'].map(id => ({ id, name: id }))
    expect(nativeChatModels(catalog, 'chat').map(m => m.id)).toEqual(['chat-latest'])
    expect(nativeChatModels(catalog, 'codex').map(m => m.id)).toEqual(['gpt-6.2-astra', 'gpt-6.2-sol'])
    expect(nativeChatModels(catalog.filter(m => m.id !== 'chat-latest'), 'chat')).toEqual([])
  })

  it('streams fragmented UTF-8 and treats an incomplete stream as failure', async () => {
    const bytes = new TextEncoder().encode(events(delta('山'), delta('海'), end))
    const parsed: string[] = []
    const stream = new ReadableStream<Uint8Array>({
      start(controller) { for (const b of bytes) controller.enqueue(Uint8Array.of(b)); controller.close() },
    })
    await expect(chatStream(stream, s => parsed.push(s))).resolves.toEqual({ text: '山海' })
    expect(parsed).toEqual(['山', '海'])
    await expect(chatStream(new Response(events(delta('partial'))).body!, () => {})).rejects.toThrow('before completing')
  })

  it('keeps a returned PNG when it is the entire response without requesting image tools', async () => {
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aJfoAAAAASUVORK5CYII='
    const event = { type: 'response.completed', response: { output: [{ type: 'image_generation_call', result: png }] } }
    await expect(chatStream(new Response(events(event)).body!, () => {})).resolves.toEqual({ text: '![PNG 1](data:image/png;base64,' + png + ')' })
  })

  it('streams two turns to the requesting renderer and resends only that conversation context', async () => {
    const requests: unknown[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      if (url.endsWith('/models')) return Response.json({ models: [{ slug: 'gpt-6.2-astra', display_name: 'Astra', visibility: 'list' }, { slug: 'chat-latest', display_name: 'Chat Latest', visibility: 'list' }] })
      requests.push(JSON.parse(String(init.body)))
      return new Response(events(delta(requests.length === 1 ? 'first' : 'second'), end))
    }))
    initNativeChat()
    const account = createHash('sha256').update('fixture-user:oaiapp_test').digest('hex')
    const sender = { id: 4, once: vi.fn(), removeListener: vi.fn(), isDestroyed: () => false, send: vi.fn() }
    const send = handlers.get('native-chat:send')!
    const base = { mode: 'codex' as const, model: 'gpt-6.2-astra', account, id: '11111111-1111-1111-1111-111111111111' }
    const first: NativeChatRequest = { ...base, turns: [{ role: 'user', content: 'hello' }] }
    const second: NativeChatRequest = { ...base, turns: [...first.turns, { role: 'assistant', content: 'first' }, { role: 'user', content: 'follow-up' }] }
    await expect(send({ sender }, first)).resolves.toEqual({ text: 'first' })
    await expect(send({ sender }, second)).resolves.toEqual({ text: 'second' })
    expect(requests).toEqual([
      { model: 'gpt-6.2-astra', input: first.turns, store: false, stream: true },
      { model: 'gpt-6.2-astra', input: second.turns, store: false, stream: true },
    ])
    expect(sender.send.mock.calls.map(c => c[2])).toEqual(['first', 'second'])
    await expect(send({ sender }, { ...second, account: 'old-account' })).rejects.toThrow('account or model changed')
    await expect(send({ sender }, { ...first, mode: 'chat' })).rejects.toThrow('account or model changed')
    await expect(send({ sender }, { ...first, model: 'chat-latest' })).rejects.toThrow('account or model changed')
    await expect(send({ sender }, { ...first, mode: 'invalid' })).rejects.toThrow('account or model changed')
    expect(requests).toHaveLength(2)
    await expect(send({ sender }, { ...first, mode: 'chat', model: 'chat-latest' })).resolves.toEqual({ text: 'second' })
    expect(requests[2]).toMatchObject({
      model: 'chat-latest', input: first.turns, store: false, stream: true,
    })
    expect(() => chatInput({ ...first, turns: [] })).toThrow('Invalid')
  })
})

it('reports provider input and output usage instead of estimating tokens', async () => {
  const completed = { type: 'response.completed', response: { usage: { input_tokens: 3, output_tokens: 5, total_tokens: 8 } } }
  await expect(chatStream(new Response(events(delta('hello'), completed)).body!, () => {}))
    .resolves.toEqual({ text: 'hello', usage: { input: 3, output: 5, total: 8 } })
})

it('limits parallel requests to the same benchmark and sends only supported effort', async () => {
  const requests: RequestInit[] = []
  let release!: () => void
  const waiting = new Promise<void>(resolve => { release = resolve })
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    if (url.endsWith('/models')) return Response.json({ models: [
      { slug: 'chat-latest', display_name: 'Chat', visibility: 'list', service_tiers: ['priority', 'ultrafast'], supported_reasoning_levels: [{ effort: 'low' }, { effort: 'high' }] },
    ] })
    requests.push(init)
    await waiting
    return new Response(events(delta('ok'), end))
  }))
  initNativeChat()
  const account = createHash('sha256').update('fixture-user:oaiapp_test').digest('hex')
  const sender = { id: 4, once: vi.fn(), removeListener: vi.fn(), isDestroyed: () => false, send: vi.fn() }
  const send = handlers.get('native-chat:send')!
  const stop = handlers.get('native-chat:stop')!
  const request = (n: number): NativeChatRequest => ({
    id: '11111111-1111-1111-1111-11111111111' + n, account, mode: 'chat',
    model: 'chat-latest', effort: 'high', speed: 'ultrafast', benchmark: { runId: '22222222-2222-2222-2222-222222222222' },
    turns: [{ role: 'user', content: 'one question' }],
  })
  await expect(send({ sender }, { ...request(9), effort: 'max' })).rejects.toThrow('does not support')
  const tasks = [0, 1, 2, 3].map(i => send({ sender }, request(i)))
  try {
    await vi.waitFor(() => expect(requests).toHaveLength(4))
    await expect(send({ sender }, request(4))).rejects.toThrow('still in progress')
    await expect(send({ sender }, { ...request(5), benchmark: undefined })).rejects.toThrow('still in progress')
    stop({ sender: { id: 7 } }, request(0).id)
    expect(requests[0]!.signal?.aborted).toBe(false)
    stop({ sender }, request(0).id)
    expect(requests[0]!.signal?.aborted).toBe(true)
    expect(requests[1]!.signal?.aborted).toBe(false)
    expect(JSON.parse(String(requests[0]!.body))).toMatchObject({ reasoning: { effort: 'high' }, service_tier: 'ultrafast' })
  } finally { release(); await Promise.allSettled(tasks) }
})

it('offers only the speed tiers declared for both account and model when the account declares limits', () => {
  expect(listedModels({ service_tiers: ['priority'], models: [
    { slug: 'a', display_name: 'A', visibility: 'list', service_tiers: [{ id: 'priority' }, { id: 'ultrafast' }] },
    { slug: 'b', display_name: 'B', visibility: 'list', service_tiers: ['ultrafast'] },
    { slug: 'c', display_name: 'C', visibility: 'list' },
  ] })).toEqual([{ id: 'a', name: 'A', speeds: ['fast'] }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }])
})

it('shows the actual tier and does not silently retry a speed rejected by authorization', async () => {
  const requests: unknown[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    if (url.endsWith('/models')) return Response.json({ service_tiers: ['priority'], models: [
      { slug: 'gpt-6.2-sol', display_name: 'Sol', visibility: 'list', service_tiers: ['fast', 'ultrafast'] },
    ] })
    requests.push(JSON.parse(String(init.body)))
    return new Response(events(delta('fast requested'), { type: 'response.completed', response: { service_tier: 'default' } }))
  }))
  initNativeChat()
  const account = createHash('sha256').update('fixture-user:oaiapp_test').digest('hex')
  const sender = { id: 4, once: vi.fn(), removeListener: vi.fn(), isDestroyed: () => false, send: vi.fn() }
  const send = handlers.get('native-chat:send')!
  const input = {
    id: '11111111-1111-1111-1111-111111111111', account, mode: 'codex', model: 'gpt-6.2-sol',
    turns: [{ role: 'user', content: 'hello' }],
  }
  await expect(send({ sender }, { ...input, speed: 'ultrafast' })).rejects.toThrow('not available')
  await expect(send({ sender }, { ...input, speed: 'fast' })).resolves.toEqual({ text: 'fast requested', speed: 'default' })
  expect(requests).toHaveLength(1)
  expect(requests[0]).toMatchObject({ service_tier: 'priority' })
})

it('keeps manual tools, source reading, and closed-book benchmarks isolated', async () => {
  const requests: any[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    if (url.endsWith('/models')) return Response.json({ models: [{ slug: 'chat-latest', display_name: 'Chat', visibility: 'list' }] })
    requests.push(JSON.parse(String(init.body)))
    const output = [{ type: 'message', content: [{ type: 'output_text', annotations: [
      { type: 'url_citation', url: 'https://example.test/article' },
      { type: 'url_citation', url: 'javascript:alert(1)' },
    ] }] }]
    return new Response(events(delta('answer'), { type: 'response.completed', response: { output } }))
  }))
  initNativeChat()
  const account = createHash('sha256').update('fixture-user:oaiapp_test').digest('hex')
  const sender = { id: 4, once: vi.fn(), removeListener: vi.fn(), isDestroyed: () => false, send: vi.fn() }
  const send = handlers.get('native-chat:send')!
  const input = {
    id: '11111111-1111-1111-1111-111111111111', account, mode: 'chat', model: 'chat-latest',
    turns: [{ role: 'user', content: 'question' }],
  }
  const benchmark = { runId: '22222222-2222-2222-2222-222222222222' }
  await expect(send({ sender }, { ...input, tool: 'web_search', benchmark })).rejects.toThrow('closed-book')
  await expect(send({ sender }, { ...input, readOnlyFilesId: 'selected-file', benchmark })).rejects.toThrow('closed-book')
  await expect(send({ sender }, { ...input, tool: 'web_search', readOnlyFilesId: 'selected-file' })).rejects.toThrow('cannot be combined')
  await expect(send({ sender }, { ...input, tool: 'local_shell' })).rejects.toThrow('Unknown ChatGPT tool')
  await expect(send({ sender }, { ...input, readOnlyFilesId: 'unselected' })).rejects.toThrow('Select the read-only')
  expect(requests).toHaveLength(0)
  await expect(send({ sender }, { ...input, tool: 'web_search' })).resolves.toEqual({ text: 'answer\n\n<https://example.test/article>' })
  expect(requests[0].tools).toEqual([{ type: 'web_search' }])
  expect(requests[0].tool_choice).toBe('required')
  await expect(send({ sender }, { ...input, tool: 'image_generation' })).rejects.toThrow('not supported with ChatGPT sign-in')
  expect(requests).toHaveLength(1)
  await send({ sender }, { ...input, readOnlyFilesId: 'selected-file' })
  expect(requests[1].tools).toBeUndefined()
  expect(requests[1].input).toEqual([{ role: 'user', content: 'question\n\nRead-only reference: service fixture' }])
  await send({ sender }, { ...input, turns: [{ role: 'user', content: 'Draw a star' }] })
  expect(requests).toHaveLength(3)
  expect(requests[2]).not.toHaveProperty('tools')
  expect(requests[2]).not.toHaveProperty('max_tool_calls')
  expect(requests[2].instructions).toContain('Image generation is unavailable')
  expect(input.turns[0]?.content).toBe('question')
})

it('allows visual benchmarks beyond 180 seconds without retrying timed-out requests', async () => {
  vi.useFakeTimers()
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms => {
    const ctrl = new AbortController()
    setTimeout(() => ctrl.abort(new DOMException('Timed out', 'TimeoutError')), ms)
    return ctrl.signal
  })
  try {
    let responseDelay = 181_000
    const fetch = vi.fn(async (url: string, init: RequestInit) => {
      if (url.endsWith('/models')) return Response.json({ models: [
        { slug: 'gpt-6.2-sol', display_name: 'Sol', visibility: 'list' },
      ] })
      return new Promise<Response>((resolve, reject) => {
        const timer = setTimeout(() => resolve(new Response(events(delta('<svg/>'), end))), responseDelay)
        init.signal?.addEventListener('abort', () => {
          clearTimeout(timer)
          reject(init.signal?.reason)
        }, { once: true })
      })
    })
    vi.stubGlobal('fetch', fetch)
    initNativeChat()
    const sender = { id: 4, once: vi.fn(), removeListener: vi.fn(), isDestroyed: () => false, send: vi.fn() }
    const send = handlers.get('native-chat:send')!
    const request: NativeChatRequest = {
      id: '11111111-1111-1111-1111-111111111111',
      account: createHash('sha256').update('fixture-user:oaiapp_test').digest('hex'),
      mode: 'codex',
      model: 'gpt-6.2-sol',
      benchmark: { runId: '22222222-2222-2222-2222-222222222222' },
      turns: [{ role: 'user', content: 'one fixture' }],
    }
    const normal = expect(send({ sender }, request)).rejects.toThrow('NATIVE_CHAT_DEADLINE_EXCEEDED')
    await vi.advanceTimersByTimeAsync(180_000)
    await normal
    const visual = { ...request, benchmark: { ...request.benchmark!, kind: 'visual' as const } }
    const long = expect(send({ sender }, visual)).resolves.toEqual({ text: '<svg/>' })
    await vi.advanceTimersByTimeAsync(181_000)
    await long
    responseDelay = 481_000
    const limited = expect(send({ sender }, visual)).rejects.toThrow('NATIVE_CHAT_DEADLINE_EXCEEDED')
    await vi.advanceTimersByTimeAsync(480_000)
    await limited
    expect(fetch.mock.calls.filter(([url]) => url.endsWith('/responses'))).toHaveLength(3)
  } finally {
    timeout.mockRestore()
    vi.useRealTimers()
  }
})
