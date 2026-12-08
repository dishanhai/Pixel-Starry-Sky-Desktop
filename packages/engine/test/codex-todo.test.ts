import { describe, expect, it } from 'vitest'
import type { EngineEvent } from '@pixelsky/protocol'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { codexTodoSteps, startCodexTodo, TODO_TOOL } from '../src/codex/todo'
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
