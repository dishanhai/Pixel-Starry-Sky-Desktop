import { isAbsolute } from 'node:path'
import { agnesContext } from '@pixelsky/engine'
import type { SessionSnapshot } from '@pixelsky/protocol'
import type { AoskEvidence } from '../../../shared/types/ai'
import { redactTaskText } from '../ai/aosk'

/** Public background for the model. These rows are not execution receipts. */
export async function aoskModelContext(snapshot: SessionSnapshot, workspacePath: string): Promise<AoskEvidence[]> {
  const items = snapshot.items.filter(item => item.kind !== 'user' || item.source !== 'aosk-correction')
  // An empty user root skips personal instructions. The shared reader opens only project AGENTS.md / agent.md.
  const context = await agnesContext(items, isAbsolute(workspacePath) ? workspacePath : '', '')
  const rows: AoskEvidence[] = []
  function add(section: string, label: string, lines: string[], limit: number): void {
    if (!lines.length) return
    const text = redactTaskText(lines.join('\n')).trim().slice(0, limit)
    if (text) rows.push({ id: 'aosk-context-' + section, kind: 'public', text: label + '\n' + text })
  }

  add('conversation', 'Recent public conversation', context.conversation.map(message =>
    message.role + ': ' + message.text.split('<oai-mem-citation>')[0].trim()), 4700)
  add('workspace', 'Project instructions', context.agentInstructions.map(entry => entry.text), 2200)
  add('todo', 'Current native TODO', context.todo?.map(step =>
    [step.status, step.taskKey, step.text].filter(Boolean).join(' ')) ?? [], 1600)
  add('memory', 'Cited memory notes', context.citedMemory ?? [], 720)
  add('summaries', 'Published reasoning summaries', context.publicSummaries ?? [], 1200)

  const runs = [...snapshot.runs.agents, ...snapshot.runs.workflows.flatMap(flow => flow.agents)]
    .filter(run => run.prompt.trim()).sort((a, b) => b.startedAt - a.startedAt)
  const briefs = new Set<string>()
  for (const task of [...runs.map(run => run.prompt), ...snapshot.subagents.map(agent => agent.task ?? '')]) {
    const brief = task.trim().slice(0, 500)
    if (brief) briefs.add(brief)
    if (briefs.size === 3) break
  }
  add('dispatch', 'Recent native agent dispatch briefs', [...briefs], 1502)

  const turnStart = items.findLastIndex(item => item.kind === 'user' && item.mode !== 'guidance')
  const recordedChecks = items.slice(turnStart + 1).filter(item => item.kind === 'command' && item.status !== 'running').slice(-5)
  add('execution', `Native execution state at capture: ${snapshot.state}`, recordedChecks.flatMap(item => item.kind === 'command'
    ? [`${item.id} · ${item.command.trim().slice(0, 130)} · ${item.status} · exit=${item.exitCode ?? 'unreported'}`]
    : []), 1000)

  const reports: string[] = []
  for (let i = items.length - 1; i >= 0 && reports.length < 3; i--) {
    const item = items[i]
    if (item.kind === 'aosk' && item.role !== 'reply' && item.role !== 'correction' && item.text.trim())
      reports.push(item.role + ': ' + item.text.trim().slice(0, 500))
  }
  add('reports', 'Previously published supervision and distillation', reports.reverse(), 1550)
  return rows
}
