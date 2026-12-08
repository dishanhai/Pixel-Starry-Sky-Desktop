import { describe, expect, it, vi } from 'vitest'
import type { EngineEvent, SessionRecord } from '@pixelsky/protocol'
import type { SessionContext } from '../src/adapter'
import type { AcpHandlers } from '../src/acp/connection'
import { OpenCodeSession, openCodeCatalog } from '../src/opencode'

const acp = vi.hoisted(() => ({ request: vi.fn(), initialize: vi.fn(), close: vi.fn(), handlers: {} as AcpHandlers }))
vi.mock('../src/acp/connection', () => ({
  AcpConnection: class {
    agent = { image: true }
    constructor(_exe: unknown, args: string[], _cwd: string, _env: unknown, handlers: AcpHandlers) {
      if (args.join(' ') !== 'acp') throw new Error('Expected stdio ACP')
      acp.handlers = handlers
    }
    initialize = acp.initialize
    request = acp.request
    close = acp.close
  },
}))

const setup = (id: string | null = null, mode: SessionRecord['permissionMode'] = 'ask') => {
  acp.request.mockReset()
  acp.initialize.mockResolvedValue({ resume: true })
  acp.close.mockResolvedValue(undefined)
  const record = { cwd: process.cwd(), engineSessionId: id, permissionMode: mode, model: 'provider/model' } as SessionRecord
  const events: EngineEvent[] = []
  const ctx: SessionContext = {
    record: () => record,
    emit: (event: EngineEvent) => events.push(event),
    setEngineSessionId: (id: string) => { record.engineSessionId = id },
    setPermissionMode: vi.fn(),
    setUltracode: vi.fn(),
    setFast: vi.fn(),
  }
  return { engine: new OpenCodeSession({ command: 'opencode', args: [] }, {}, ctx), events, record }
}

describe('OpenCode ACP', () => {
  it('parses CLI model IDs without treating diagnostic lines as available models', () => {
    expect(openCodeCatalog('OpenCode models:\r\np/a\r\np/a\np/codex/gpt\nfailed temporarily').models?.map(m => m.id))
      .toEqual(['p/a', 'p/codex/gpt'])
  })

  it('selects the configured model, streams text, and waits for a one-time permission choice', async () => {
    const { engine, events, record } = setup()
    let granted: unknown
    acp.request.mockImplementation(async (method: string) => {
      if (method === 'session/new') return { sessionId: 'native', configOptions: [{ id: 'model', currentValue: 'p/default' }] }
      if (method === 'session/prompt') {
        granted = await acp.handlers.request?.('session/request_permission', {
          sessionId: 'native',
          toolCall: { toolCallId: 'one', title: 'Write fixture', kind: 'edit' },
          options: [{ kind: 'allow_always', optionId: 'persistent' }, { kind: 'allow_once', optionId: 'once' }],
        })
        acp.handlers.notification?.('session/update', {
          sessionId: 'native', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Hello' } },
        })
        return { stopReason: 'end_turn' }
      }
      return {}
    })
    engine.send('hello', 'turn', 'user')
    const request = await vi.waitFor(() => {
      const event = events.find(e => e.type === 'approval_request')
      expect(event?.request).toMatchObject({ alwaysScopes: [], canAllowAll: false })
      return event!.request
    })
    expect(granted).toBeUndefined()
    engine.answer(request.requestId, { type: 'allow' })
    await vi.waitFor(() => expect(events).toContainEqual(expect.objectContaining({ type: 'turn_completed', outcome: 'completed' })))
    expect(acp.request).toHaveBeenCalledWith('session/set_config_option', {
      sessionId: 'native', configId: 'model', value: 'provider/model',
    })
    expect(record.engineSessionId).toBe('native')
    expect(granted).toEqual({ outcome: { outcome: 'selected', optionId: 'once' } })
    expect(events).toContainEqual(expect.objectContaining({ type: 'item_delta', delta: 'Hello' }))
  })

  it('never starts a replacement conversation when native resume fails', async () => {
    const { engine, events, record } = setup('preserved')
    acp.request.mockRejectedValue(new Error('Cannot resume'))
    engine.send('hello', 'turn', 'user')
    await vi.waitFor(() => expect(events).toContainEqual(expect.objectContaining({ type: 'turn_completed', outcome: 'failed' })))
    expect(acp.request.mock.calls.map(args => args[0])).toEqual(['session/resume'])
    expect(record.engineSessionId).toBe('preserved')
  })

  it('fails closed before starting an unsupported plan/read-only mode', async () => {
    const { engine, events } = setup(null, 'plan')
    engine.send('hello', 'turn', 'user')
    await vi.waitFor(() => expect(events).toContainEqual(expect.objectContaining({ type: 'turn_completed', outcome: 'failed' })))
    expect(acp.request).not.toHaveBeenCalled()
  })
})
