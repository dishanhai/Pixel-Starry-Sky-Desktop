import { describe, expect, it } from 'vitest'
import type { EngineEvent } from '@pixelsky/protocol'
import { codexItems } from '../src/codex/native'
import { CodexTranslator } from '../src/codex/translate'

const entry = { path: 'MEMORY.md', lineStart: 4, lineEnd: 6, note: 'matched preference' }
const reply = {
  type: 'agentMessage',
  id: 'answer',
  text: 'Done.',
  memoryCitation: {
    entries: [
      { ...entry, secret: 'not part of receipt' },
      { ...entry, lineEnd: 2 },
      { ...entry, lineStart: '4' },
    ],
    threadIds: ['private-memory-thread'],
  },
}

describe('Codex memory metadata', () => {
  it('publishes only native citation fields on the completed message', () => {
    const events: EngineEvent[] = []
    const translator = new CodexTranslator(event => events.push(event))
    translator.item({ type: 'agentMessage', id: 'answer' }, false)
    translator.delta('item/agentMessage/delta', { itemId: 'answer', delta: 'Done.' })
    translator.item(reply, true)
    const completed = events.at(-1)
    expect(completed).toMatchObject({
      type: 'item_completed',
      item: { kind: 'assistant', id: 'cx-answer', text: 'Done.', memoryCitations: [entry] },
    })
    expect(JSON.stringify(completed)).not.toMatch(/private-memory-thread|not part of receipt/)
  })

  it('keeps citations and tool identity when translating recorded turns', () => {
    const items = codexItems([
      {
        id: 'turn',
        status: 'completed',
        items: [
          {
            type: 'mcpToolCall',
            id: 'search',
            server: 'magpie_memory_pixelsky',
            tool: 'memory_search',
            status: 'completed',
          },
          reply,
        ],
      },
    ])
    expect(items).toMatchObject([
      { kind: 'tool', id: 'cx-search', memoryAction: 'read' },
      { kind: 'assistant', id: 'cx-answer', memoryCitations: [entry] },
    ])
  })

  it.each([
    ['magpie_memory', 'memory_context', 'read'],
    ['magpie-memory', 'memory_save', 'write'],
    ['memory', 'delete_relations', 'write'],
    ['memory', 'search_nodes', 'read'],
    ['memory', 'unknown_tool', undefined],
    ['unrelated', 'memory_search', undefined],
  ])('classifies only known identities: %s / %s', (server, tool, action) => {
    const translator = new CodexTranslator(() => {})
    const item = { type: 'mcpToolCall', id: 'call', server, tool }
    translator.item({ ...item, status: 'inProgress' }, false)
    expect(translator.items.get('cx-call')).toMatchObject(action ? { memoryAction: action } : { kind: 'tool' })
    if (!action) expect(translator.items.get('cx-call')).not.toHaveProperty('memoryAction')
    translator.item({ ...item, status: 'failed' }, true)
    expect(translator.items.get('cx-call')).toMatchObject({
      status: 'failed',
      ...(action ? { memoryAction: action } : {}),
    })
  })

  it('does not infer memory use from message text', () => {
    const translator = new CodexTranslator(() => {})
    translator.item({ type: 'agentMessage', id: 'text', text: 'I used memory.' }, true)
    expect(translator.items.get('cx-text')).not.toHaveProperty('memoryCitations')
  })
})
