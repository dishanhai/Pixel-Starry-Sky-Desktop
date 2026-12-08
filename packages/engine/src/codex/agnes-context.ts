import { open, realpath, stat } from 'node:fs/promises'
import { join, relative } from 'node:path'
import type { Item, TodoStep } from '@pixelsky/protocol'

export const AGNES_DISPATCH_BRIEF =
  'When using spawn_agent, write a short, self-contained dispatch brief at the start of the task message: ' +
  'what the worker must accomplish, why it is being delegated, and the key constraints or acceptance criteria. ' +
  'Agnes evaluates that actual message before dispatch. Do not call a separate evaluator or include raw logs, secrets, or private reasoning.'

export interface AgnesContext {
  conversation: { role: 'user' | 'assistant'; text: string }[]
  agentInstructions: { scope: 'user' | 'workspace'; text: string }[]
  todo?: TodoStep[]
  citedMemory?: string[]
  publicSummaries?: string[]
}

function visibleConversation(items: readonly Item[]): AgnesContext['conversation'] {
  const messages: AgnesContext['conversation'] = []
  let remaining = 4_500
  for (let i = items.length - 1; i >= 0 && remaining > 0 && messages.length < 12; i--) {
    const item = items[i]
    if (item.kind === 'user') {
      if (item.reconnect !== undefined || item.dismissed) continue
    } else if (item.kind !== 'assistant' || item.status !== 'completed') continue
    const text = item.text.trim().slice(0, Math.min(remaining, 1_500))
    if (!text) continue
    messages.push({ role: item.kind, text })
    remaining -= text.length
  }
  return messages.reverse()
}

async function readInstructions(root: string): Promise<string> {
  if (!root) return ''
  const directory = await realpath(root).catch(() => '')
  if (!directory) return ''
  for (const name of ['AGENTS.md', 'agent.md']) {
    try {
      const path = join(directory, name)
      // Only these explicit files are eligible. Do not follow links into other directories.
      if (relative(path, await realpath(path)) || !(await stat(path)).isFile()) continue
      const file = await open(path, 'r')
      try {
        if (!(await file.stat()).isFile()) continue
        const buffer = Buffer.alloc(4_096)
        const { bytesRead } = await file.read(buffer, 0, buffer.length, 0)
        return buffer.subarray(0, bytesRead).toString('utf8').replace(/\uFFFD$/, '').trim()
      } finally {
        await file.close()
      }
    } catch {
      // Missing or unreadable AGENTS.md does not block the dispatch.
    }
  }
  return ''
}

/** Build this at an actual dispatch, from the parent session only. No tool or attachment reads. */
export async function agnesContext(items: readonly Item[], cwd: string, codexHome: string): Promise<AgnesContext> {
  const conversation = visibleConversation(items)
  const [user, workspace] = await Promise.all([readInstructions(codexHome), readInstructions(cwd)])
  const agentInstructions: AgnesContext['agentInstructions'] = []
  if (user) agentInstructions.push({ scope: 'user', text: user })
  if (workspace && workspace !== user) agentInstructions.push({ scope: 'workspace', text: workspace })
  const start = items.findLastIndex(item => item.kind === 'user' && item.mode !== 'guidance' && item.reconnect === undefined && !item.dismissed)
  const current = items.slice(start + 1)
  const plan = current.findLast(item => item.kind === 'todo')
  const todo = plan?.steps.slice(0, 12).map(({ taskKey, text, status }) => ({
    ...(taskKey ? { taskKey: taskKey.slice(0, 24) } : {}),
    text: text.slice(0, 200),
    status,
  }))
  const citedMemory: string[] = []
  const publicSummaries: string[] = []
  for (let i = current.length - 1; i >= 0 && (citedMemory.length < 3 || publicSummaries.length < 2); i--) {
    const item = current[i]
    if (item.kind === 'assistant' && item.status === 'completed' && citedMemory.length < 3) {
      for (const citation of item.memoryCitations ?? []) {
        const note = citation.note.trim().slice(0, 240)
        if (note && !citedMemory.includes(note)) citedMemory.push(note)
        if (citedMemory.length === 3) break
      }
    } else if (item.kind === 'reasoning' && item.publicSummary === true && item.status === 'completed' && publicSummaries.length < 2) {
      const summary = item.text.trim().slice(0, 600)
      if (summary) publicSummaries.push(summary)
    }
  }
  return {
    conversation, agentInstructions,
    ...(todo?.length ? { todo } : {}),
    ...(citedMemory.length ? { citedMemory: citedMemory.reverse() } : {}),
    ...(publicSummaries.length ? { publicSummaries: publicSummaries.reverse() } : {}),
  }
}
