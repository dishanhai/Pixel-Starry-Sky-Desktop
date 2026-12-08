import { MAX_PNG_BASE64, pngImage, stripReplyBitmaps } from '../../shared/types/response-images'
import { createHash } from 'node:crypto'
import { decodeJwt } from 'jose'
import { createChatReadOnlyFiles } from './chat-readonly-files'
import { handle } from '../ipc/guard'
import { API, accessToken, disconnect, loadConnection, signIn } from './authorization'
import { NATIVE_CHAT_EFFORTS, MAX_BENCHMARK_CONCURRENCY, nativeChatEfforts, nativeChatModels, nativeChatSpeeds, type NativeChatSpeed, type NativeChatReply, type NativeChatModel, type NativeChatRequest, type NativeChatTurn, type NativeChatUsage } from '../../shared/types/native-chat'

import { NATIVE_CHAT_DEADLINE_ERROR, NATIVE_CHAT_TIMEOUT_MS, NATIVE_CHAT_VISUAL_TIMEOUT_MS } from '../../shared/types/native-chat'

const accountKey = (c: { subject: string; clientId: string }) =>
  createHash('sha256').update(c.subject + ':' + c.clientId).digest('hex')

export function chatInput(request: NativeChatRequest): NativeChatTurn[] {
  const turns = Array.isArray(request?.turns) ? request.turns.map(turn =>
    turn?.role === 'assistant' && typeof turn.content === 'string'
      ? { ...turn, content: stripReplyBitmaps(turn.content) } : turn,
  ) : request?.turns
  if (!Array.isArray(turns) || turns.length > 100 || turns.at(-1)?.role !== 'user' ||
      !turns.every(t => t && (t.role === 'user' || t.role === 'assistant') &&
        typeof t.content === 'string' && t.content.trim() && t.content.length <= 64_000) ||
      turns.reduce((size, t) => size + t.content.length, 0) > 400_000)
    throw new Error('Invalid or oversized chat. Start a new conversation to continue.')
  return turns.map(({ role, content }) => ({ role, content }))
}

function responseSpeed(tier: unknown): NativeChatSpeed | undefined {
  return tier === 'priority' || tier === 'fast' ? 'fast'
    : tier === 'ultrafast' || tier === 'default' ? tier : undefined
}

export function advertisedSpeedTiers(raw: unknown): NativeChatSpeed[] | undefined {
  if (!Array.isArray(raw)) return undefined
  return [...new Set(raw.map(tier => responseSpeed(typeof tier === 'string' ? tier : tier?.id))
    .filter((tier): tier is 'fast' | 'ultrafast' => tier === 'fast' || tier === 'ultrafast'))]
}

function subscriptionLabel(access: string | undefined): string | undefined {
  if (!access) return undefined
  try {
    // The issuer's claim is display-only. The authenticated catalog and service enforce access.
    const auth = decodeJwt(access)['https://api.openai.com/auth'] as { chatgpt_plan_type?: unknown } | undefined
    const plan = auth?.chatgpt_plan_type
    return typeof plan === 'string' && /^[a-z0-9_ -]{1,40}$/i.test(plan) ? plan : undefined
  } catch { return undefined }
}

export function listedModels(raw: unknown): NativeChatModel[] {
  const catalog = raw as { models?: unknown; service_tiers?: unknown; serviceTiers?: unknown } | undefined
  const models = catalog?.models
  const accountTiers = advertisedSpeedTiers(catalog?.service_tiers ?? catalog?.serviceTiers)
  if (!Array.isArray(models)) throw new Error('ChatGPT did not return a usable model list.')
  return models.flatMap(model => {
    if (model?.visibility !== 'list' || typeof model.slug !== 'string' || typeof model.display_name !== 'string') return []
    const levels: unknown = model.supported_reasoning_levels ?? model.supportedReasoningEfforts
    const supported = Array.isArray(levels)
      ? levels.map(level => typeof level === 'string' ? level : level?.effort ?? level?.reasoningEffort)
      : null
    const declared = advertisedSpeedTiers(model.service_tiers ?? model.serviceTiers ?? model.additionalSpeedTiers)
    const speeds = declared?.filter(tier => !accountTiers || accountTiers.includes(tier))
    return [{
      id: model.slug,
      name: model.display_name,
      ...(speeds?.length ? { speeds } : {}),
      ...(supported ? { efforts: NATIVE_CHAT_EFFORTS.filter(effort => supported.includes(effort)) } : {}),
    }]
  })
}

export function reportedChatUsage(raw: unknown): NativeChatUsage | undefined {
  const { input_tokens: input, output_tokens: output, total_tokens: total } =
    (raw ?? {}) as { input_tokens?: unknown; output_tokens?: unknown; total_tokens?: unknown }
  const count = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
  if (!count(input) || !count(output)) return undefined
  const sum = input + output
  if (!count(sum)) return undefined
  return { input, output, total: count(total) ? total : sum }
}

function responseSources(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const urls = new Set<string>()
  for (const item of raw) {
    if (item?.type !== 'message' || !Array.isArray(item.content)) continue
    for (const part of item.content) {
      if (part?.type !== 'output_text' || !Array.isArray(part.annotations)) continue
      for (const citation of part.annotations) {
        if (citation?.type !== 'url_citation' || typeof citation.url !== 'string') continue
        try {
          const url = new URL(citation.url)
          if ((url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password) urls.add(url.href)
        } catch { /* malformed provider citation */ }
        if (urls.size >= 12) return [...urls]
      }
    }
  }
  return [...urls]
}

export async function chatStream(
  body: ReadableStream<Uint8Array>,
  onDelta: (delta: string) => void,
): Promise<NativeChatReply> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = '', output = ''
  const images = new Set<string>()
  function collectImage(item: { type?: string; result?: unknown; status?: string } | undefined) {
    if (images.size >= 2 || item?.type !== 'image_generation_call' || typeof item.result !== 'string' ||
        (item.status && item.status !== 'completed')) return
    const png = pngImage(item.result)
    if (png) images.add(png)
  }
  try {
    for (;;) {
      const next = await reader.read()
      if (next.done) break
      buffer += decoder.decode(next.value, { stream: true })
      const frames = buffer.split(/\r?\n\r?\n/)
      buffer = frames.pop() ?? ''
      if (buffer.length > 2 * MAX_PNG_BASE64 + 256_000) throw new Error('ChatGPT sent an oversized event.')
      for (const frame of frames) {
        const data = frame.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n')
        if (!data || data === '[DONE]') continue
        const event = JSON.parse(data)
        if (event.type === 'response.completed') {
          if (Array.isArray(event.response?.output))
            for (const item of event.response.output) collectImage(item)
          if (!output && !images.size) throw new Error('ChatGPT completed without a supported reply.')
          const usage = reportedChatUsage(event.response?.usage)
          const speed = responseSpeed(event.response?.service_tier)
          const sources = responseSources(event.response?.output)
          return {
                        text: [
              output,
              ...[...images].map((url: string, i: number) => '![PNG ' + (i + 1) + '](' + url + ')'),
              sources.length ? sources.map(url => '<' + url + '>').join('\n') : '',
            ]
              .filter(Boolean).join('\n\n'),
            ...(usage ? { usage } : {}),
            ...(speed ? { speed } : {}),
          }
        }
        if (event.type === 'response.output_item.done') collectImage(event.item)
        if (['response.failed', 'response.incomplete', 'error'].includes(event.type))
          throw new Error('ChatGPT did not complete the reply.')
        if (event.type === 'response.output_text.delta' && typeof event.delta === 'string') {
          output += event.delta
          onDelta(event.delta)
        }
      }
    }
    throw new Error('ChatGPT disconnected before completing the reply.')
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

async function request(path: 'models' | 'responses', init: RequestInit = {}) {
  const headers = { ...init.headers, Authorization: 'Bearer ' + await accessToken() }
  const response = await fetch(API + '/' + path, { ...init, headers, redirect: 'error' })
  if (!response.ok) throw new Error('ChatGPT request failed (HTTP ' + response.status + ').')
  return response
}

export function initNativeChat() {
  const files = createChatReadOnlyFiles()
  const active = new Map<string, { owner: number; batch: string | null; model: string; account: string; controller: AbortController }>()
  let models: { account: string; list: NativeChatModel[] } | null = null
  let changingAccount = false
  const state = async () => {
    const c = await loadConnection()
    if (!c) return null
    const account = accountKey(c)
    if (models?.account !== account) {
      const response = await request('models', { signal: AbortSignal.timeout(15_000) })
      models = { account, list: listedModels(await response.json()) }
    }
    const plan = subscriptionLabel((await loadConnection())?.access)
    return { account, models: models.list, ...(plan ? { plan } : {}) }
  }
  handle('native-chat:state', state)
  handle('native-chat:pick-files', async (event, dropped?: unknown) => {
    if (changingAccount || active.size || !await loadConnection())
      throw new Error('Connect your ChatGPT account and wait for the current operation to finish.')
    return await files.pick(event.sender, dropped)
  })
  handle('native-chat:account', async (_event, action: unknown) => {
    if (changingAccount || active.size) throw new Error('Wait for the current ChatGPT operation to finish.')
    if (action !== 'connect' && action !== 'disconnect') throw new Error('Unknown ChatGPT account action.')
    changingAccount = true
    try {
      models = null
      files.clear()
      if (action === 'connect') await signIn()
      else await disconnect()
      return await state()
    } finally { changingAccount = false }
  })
  handle('native-chat:send', async (event, input: NativeChatRequest) => {
    const batch = input?.benchmark?.runId ?? null
    if (input?.benchmark && (typeof batch !== 'string' || !/^[a-f0-9-]{36}$/.test(batch)))
      throw new Error('Invalid benchmark run.')
    if (input.benchmark?.kind !== undefined && input.benchmark.kind !== 'visual')
      throw new Error('Invalid benchmark kind.')
    const sender = event.sender
    if (changingAccount || active.size >= MAX_BENCHMARK_CONCURRENCY ||
        [...active.values()].some(a => !batch || a.batch !== batch || a.owner !== sender.id ||
          a.model !== input.model || a.account !== input.account))
      throw new Error('Another ChatGPT operation is still in progress.')
    if (typeof input?.id !== 'string' || !/^[a-f0-9-]{36}$/.test(input.id) || active.has(input.id))
      throw new Error('Invalid chat request.')
    if (input.tool !== undefined && input.tool !== 'web_search' && input.tool !== 'image_generation' && input.tool !== 'text_only')
      throw new Error('Unknown ChatGPT tool.')
    if (input.tool === 'image_generation')
      throw new Error('Image generation is not supported with ChatGPT sign-in.')
    if (batch && (input.tool !== undefined || input.readOnlyFilesId !== undefined))
      throw new Error('Tools and files are not available in closed-book benchmarks.')
    if (input.tool && input.tool !== 'text_only' && input.readOnlyFilesId !== undefined)
      throw new Error('Read-only source context cannot be combined with hosted tools.')
    const turns = chatInput(input)
    if (batch && turns.length !== 1) throw new Error('Benchmark requests must be independent.')
    const controller = new AbortController()
    const stop = () => controller.abort()
    active.set(input.id, { owner: sender.id, batch, model: input.model, account: input.account, controller })
    sender.once('destroyed', stop)
    let deadline: AbortSignal | undefined
    try {
      const c = await state()
      const model = c && nativeChatModels(c.models, input.mode).find(model => model.id === input.model)
      if (!c || c.account !== input.account || !model)
        throw new Error('The ChatGPT account or model changed. Reconnect before sending.')
      const effort = input.effort
      if (effort !== undefined && !nativeChatEfforts(input.mode, model).includes(effort))
        throw new Error('The selected model does not support this reasoning effort.')
      const speed = input.speed
      if (speed !== undefined && !nativeChatSpeeds(model).includes(speed))
        throw new Error('The selected speed is not available for this account and model.')
      if (input.readOnlyFilesId !== undefined) {
        const context = files.context(sender.id, input.readOnlyFilesId)
        const latest = turns[turns.length - 1]!
        latest.content += '\n\n' + context
        chatInput({ ...input, turns })
      }
      // ChatGPT plan-usage tokens do not support hosted image generation or max_tool_calls.
      deadline = AbortSignal.timeout(input.benchmark?.kind === 'visual' ? NATIVE_CHAT_VISUAL_TIMEOUT_MS : NATIVE_CHAT_TIMEOUT_MS)
      const response = await request('responses', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        body: JSON.stringify({
          model: input.model, input: turns, store: false, stream: true,
          ...(input.mode === 'chat' && !batch ? { instructions: 'Image generation is unavailable in this chat. Do not claim to generate an image. You can still write an image prompt or SVG code if asked.' } : {}),
          ...(input.tool === 'web_search' ? { tools: [{ type: 'web_search' }], tool_choice: 'required' } : {}),
          ...(effort === undefined ? {} : { reasoning: { effort } }),
          ...(speed === 'fast' ? { service_tier: 'priority' } : speed === 'ultrafast' ? { service_tier: speed } : {}),
        }),
        signal: AbortSignal.any([controller.signal, deadline]),
      })
      if (!response.body) throw new Error('ChatGPT returned no reply stream.')
      return await chatStream(response.body, delta => {
        if (!sender.isDestroyed()) sender.send('native-chat:delta', input.id, delta)
      })
    } catch (error) {
      if (input.benchmark && deadline?.aborted && !controller.signal.aborted) throw new Error(NATIVE_CHAT_DEADLINE_ERROR)
      throw error
    } finally {
      sender.removeListener('destroyed', stop)
      active.delete(input.id)
    }
  })
  handle('native-chat:stop', (event, id: unknown) => {
    const request = typeof id === 'string' ? active.get(id) : undefined
    if (request?.owner === event.sender.id) request?.controller.abort()
  })
}
