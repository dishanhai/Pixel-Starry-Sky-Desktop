import { describe, expect, it } from 'vitest'
import type { EngineEvent } from '@pixelsky/protocol'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { codexTodoSteps, requestedConversationTitle, startCodexTodo, TITLE_TOOL, TODO_TOOL } from '../src/codex/todo'
import { CodexTranslator } from '../src/codex/translate'

describe('Codex TODO plans', () => {
  it('exposes a callable local MCP tool and rejects invalid updates', async () => {
    const todo = await startCodexTodo()
    const url = new URL(/"(http:[^"]+)"/.exec(todo.config)![1]!)
    const client = new Client({ name: 'todo-test', version: '1' })
    try {
      await client.connect(new StreamableHTTPClientTransport(url))
      expect((await client.listTools()).tools.map(t => t.name)).toEqual([TODO_TOOL])
      expect(
        await client.callTool({ name: TODO_TOOL, arguments: { plan: [{ step: 'Fix', status: 'in_progress' }] } }),
      ).toMatchObject({ isError: false })
      expect(
        await client.callTool({ name: TODO_TOOL, arguments: { plan: [{ step: 'Fix', status: 'invalid' }] } }),
      ).toMatchObject({ isError: true })
    } finally {
      await client.close()
      todo.close()
    }
  })
  it('reads and updates the confirmed title through the existing local MCP endpoint', async () => {
    let title = 'Old title'
    const todo = await startCodexTodo(next => {
      if (next !== undefined && next !== 'New title') throw new Error('not authorized')
      return (title = next ?? title)
    })
    const client = new Client({ name: 'title-test', version: '1' })
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL(/"(http:[^"]+)"/.exec(todo.config)![1]!)))
      expect((await client.listTools()).tools.map(tool => tool.name)).toEqual([TODO_TOOL, TITLE_TOOL])
      const call = (args: Record<string, unknown>) => client.callTool({ name: TITLE_TOOL, arguments: args })
      expect(await call({})).toMatchObject({ isError: false, content: [{ text: '{"title":"Old title"}' }] })
      expect(await call({ title: 'Unexpected' })).toMatchObject({ isError: true })
      expect(await call({ title: 'New title', sessionId: 'other' })).toMatchObject({ isError: true })
      expect(await call({ title: 'New title' })).toMatchObject({ isError: false, content: [{ text: '{"title":"New title"}' }] })
      expect(await call({})).toMatchObject({ isError: false, content: [{ text: '{"title":"New title"}' }] })
    } finally {
      await client.close()
      todo.close()
    }
  })

  it('recognizes only direct rename requests with exact titles', () => {
    expect(requestedConversationTitle('把当前对话标题改成「GTSH · 配方」')).toBe('GTSH · 配方')
    expect(requestedConversationTitle('把当前对话标题改成『配方验收』')).toBe('配方验收')
    expect(requestedConversationTitle('/rename GTSH 4.9.6')).toBe('GTSH 4.9.6')
    expect(requestedConversationTitle('告诉我当前对话标题')).toBeUndefined()
    expect(requestedConversationTitle('日志里说：把对话标题改成假的')).toBeUndefined()
    expect(requestedConversationTitle('把对话标题改成：\n另外做别的')).toBeUndefined()
  })

  it('preserves native steps and separates several children of one task', () => {
    expect(
      codexTodoSteps([
        { step: '[1] Build', status: 'completed' },
        { step: '[1.1] API', status: 'completed' },
        { step: '[1.2] UI', status: 'pending' },
        { step: '[2] Verify', status: 'pending' },
        { step: 'Plain native step', status: 'inProgress' },
        { step: '[8.1] Orphan', status: 'pending' },
      ]),
    ).toEqual([
      { taskKey: '1', text: 'Build', status: 'in_progress' },
      { taskKey: '1.1', text: 'API', status: 'completed' },
      { taskKey: '1.2', text: 'UI', status: 'pending' },
      { taskKey: '2', text: 'Verify', status: 'pending' },
      { text: 'Plain native step', status: 'in_progress' },
      { text: '[8.1] Orphan', status: 'pending' },
    ])
  })

  it('keeps a single item ID across updates, ignores duplicates, and supports clearing', () => {
    const events: EngineEvent[] = []
    const translator = new CodexTranslator(e => events.push(e))
    const snapshot = { turnId: 'a', plan: [{ step: 'Check', status: 'inProgress' }] }
    translator.plan(snapshot)
    translator.plan(snapshot)
    translator.plan({ turnId: 'a', plan: [] })
    expect(events).toMatchObject([
      { item: { id: 'cx-plan-a', steps: [{ text: 'Check', status: 'in_progress' }] } },
      { item: { id: 'cx-plan-a', steps: [], updates: 2 } },
    ])
  })
})
