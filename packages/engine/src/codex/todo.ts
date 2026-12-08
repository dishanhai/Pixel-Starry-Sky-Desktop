import type { TodoStep } from '@pixelsky/protocol'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { array, object, string } from './process'

export const TODO_SERVER = 'pixelsky_live_todo'
export const TODO_TOOL = 'update_todo'
export const TITLE_TOOL = 'conversation_title'

const titleTool = {
  name: TITLE_TOOL,
  description: 'Read the exact current conversation title, or set the exact new title explicitly supplied by the user. Report the title from the result, not from guesses or old messages.',
  inputSchema: {
    type: 'object' as const,
    properties: { title: { type: 'string', description: 'Omit to read. To rename, use the exact title from the current user request.' } },
    additionalProperties: false,
  },
}

export const CODEX_TITLE_INSTRUCTIONS = 'When asked for the current conversation title or an explicit rename, use conversation_title and tell the user the confirmed title. To rename, pass the exact title they supplied. If the tool refuses or is unavailable, do not claim the title changed.'

/** Exact, single-message rename requests. Never interpret code, quotes or tool output as authorization. */
export function requestedConversationTitle(text: string): string | undefined {
  if (/[\r\n]/.test(text.trim())) return undefined
  const match = /^(?:\/rename[ \t]+|(?:请\s*)?(?:把|将)?(?:当前|本|这(?:个|段))?(?:对话|会话)(?:的)?标题(?:改为|改成|重命名为|设为)\s*[:：]?\s*)(.+)$/u.exec(text.trim())
  const name = match?.[1]?.trim()
  if (!name) return undefined
  return (/^「(.+)」$|^『(.+)』$|^“(.+)”$|^"(.+)"$/u.exec(name)?.slice(1).find(Boolean) ?? name).trim() || undefined
}

export const CODEX_TODO_INSTRUCTIONS = `For multi-step work, use PixelSky's update_todo tool before substantial work and update it as each item starts or finishes. PixelSky displays the TODO list live. Skip it for simple questions or small single-step changes unless the user asks for a TODO list; you can start a plan later if the work grows. Do not simulate tool updates in chat.
When a task has subtasks, use stable keys in step text: "[1] Implement", "[1.1] Add API", "[1.2] Wire UI", "[2] Verify". Put children immediately under their parent and leave unrelated steps unchanged. Send the full current plan on each update, changing only the entries that need an update. Mark each completed subtask separately and mark the parent completed only when all its subtasks are done. Keep unfinished work pending or in progress if blocked.`

// Codex's native plan has flat string/status rows. Group only explicit keys;
// free-form plans and malformed keys still render as ordinary rows.
export function codexTodoSteps(plan: unknown): TodoStep[] {
  const steps: TodoStep[] = []
  const seen = new Set<string>()
  let parent: TodoStep | undefined
  for (const value of array(plan)) {
    const row = object(value)
    const raw = string(row.step)
    const status =
      row.status === 'completed'
        ? 'completed'
        : row.status === 'inProgress' || row.status === 'in_progress'
          ? 'in_progress'
          : 'pending'
    const step: TodoStep = { text: raw, status }
    const match = /^\[([1-9]\d*)(\.[1-9]\d*)?\]\s+(\S[\s\S]*)$/.exec(raw)
    const key = match && match[1] + (match[2] ?? '')
    if (match && key && !seen.has(key) && (!match[2] || parent?.taskKey === match[1])) {
      step.taskKey = key
      step.text = match[3]
      seen.add(key)
      if (match[2]) {
        if (parent?.status === 'completed' && status !== 'completed') parent.status = 'in_progress'
      } else {
        parent = step
      }
    } else {
      parent = undefined
    }
    steps.push(step)
  }
  return steps
}

const todoTool = {
  name: TODO_TOOL,
  // The server only validates arguments; the client displays the result as conversation progress.
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  description:
    'Track multi-step work in the visible TODO bar before substantial work, and update each step as it starts or finishes. Skip simple work unless asked. Submit the full plan, keeping other tasks unchanged.',
  inputSchema: {
    type: 'object' as const,
    required: ['plan'],
    properties: {
      plan: {
        type: 'array',
        description: 'Full current list in display order. Use [1] for a parent and [1.1], [1.2] for its children.',
        items: {
          type: 'object',
          properties: {
            step: { type: 'string' },
            status: { type: 'string', enum: ['pending', 'in_progress', 'completed'] },
          },
          required: ['step', 'status'],
          additionalProperties: false,
        },
      },
    },
    additionalProperties: false,
  },
}

export async function startCodexTodo(
  conversationTitle?: (title?: string) => string,
): Promise<{ config: string; close: () => void }> {
  const route = '/' + randomUUID()
  const http = createServer(async (req, res) => {
    if (req.url !== route) {
      res.writeHead(404).end()
      return
    }
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
    const server = new Server({ name: TODO_SERVER, version: '1.0.0' }, { capabilities: { tools: {} } })
    server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: conversationTitle ? [todoTool, titleTool] : [todoTool] }))
    server.setRequestHandler(CallToolRequestSchema, ({ params }) => {
      if (params.name === TITLE_TOOL && conversationTitle) {
        try {
          const args = params.arguments ?? {}
          const title = args.title
          if (Object.keys(args).some(key => key !== 'title') || (title !== undefined && typeof title !== 'string'))
            throw new Error('Expected only an optional title string.')
          const saved = conversationTitle(title)
          return { isError: false, content: [{ type: 'text' as const, text: JSON.stringify({ title: saved }) }] }
        } catch (error) {
          return { isError: true, content: [{ type: 'text' as const, text: String((error as Error).message) }] }
        }
      }
      const plan = params.arguments?.plan
      const valid =
        params.name === TODO_TOOL &&
        Array.isArray(plan) &&
        plan.every(value => {
          const row = object(value)
          return !!string(row.step).trim() && ['pending', 'in_progress', 'completed'].includes(string(row.status))
        })
      return {
        isError: !valid,
        content: [{ type: 'text', text: valid ? 'TODO updated.' : 'Supply a list of steps with valid statuses.' }],
      }
    })
    res.on('close', () => void server.close())
    try {
      await server.connect(transport)
      await transport.handleRequest(req, res)
    } catch {
      if (!res.headersSent) res.writeHead(500).end()
    }
  })
  const port = await new Promise<number>((resolve, reject) => {
    http.once('error', reject)
    http.listen(0, '127.0.0.1', () => {
      const address = http.address()
      if (address && typeof address === 'object') resolve(address.port)
    })
  })
  http.unref()
  return {
    config: `mcp_servers.${TODO_SERVER}={ url = "http://127.0.0.1:${port}${route}" }`,
    close: () => {
      http.close()
      http.closeAllConnections()
    },
  }
}
