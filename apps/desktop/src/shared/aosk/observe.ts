import type { Item, SessionSnapshot, TurnOutcome, TurnUsage } from '@pixelsky/protocol'
import { transition } from './kernel'
import type { Task } from './types'

/** Locate evidence inside one exact turn, stopping at the next normal user message. */
export function turnItems(items: readonly Item[], turnId: string): Item[] {
  const start = items.findIndex(i => i.kind === 'user' && i.turnId === turnId && i.mode !== 'guidance')
  if (start < 0) return []
  const end = items.findIndex((i, n) => n > start && i.kind === 'user' && i.mode !== 'guidance')
  return items.slice(start + 1, end < 0 ? undefined : end)
}

type CommandItem = Extract<Item, { kind: 'command' }>

/** A command label is not an execution identity: a sibling agent or a different
 * workspace/shell can run exactly the same script. Never guess an omitted cwd. */
export function commandScope(item: CommandItem): string | null {
  if (
    !item.command ||
    !item.cwd ||
    !/^(?:\/|[a-z]:[\\/]|\\\\)/i.test(item.cwd) ||
    (item.subagent && !item.subagentCall)
  )
    return null
  return JSON.stringify([
    item.cwd,
    item.command,
    item.subagentCall,
    item.subagent,
    item.wrapper?.shell,
    item.wrapper?.line,
    item.wrapper?.extra,
  ])
}

export function outstandingFailures(items: readonly Item[]): Map<string, string> {
  const failures = new Map<string, string>()
  for (const item of items) {
    if (item.kind === 'command') {
      const key = commandScope(item) ?? JSON.stringify(['receipt', item.id])
      if (item.status === 'failed' || (item.exitCode != null && item.exitCode !== 0)) failures.set(key, item.id)
      else if (item.status === 'completed' && item.exitCode === 0 && !item.cut) failures.delete(key)
    } else if (item.kind === 'tool' && (item.status === 'failed' || item.status === 'declined')) {
      // A generic tool receipt does not identify all of its input parameters.
      failures.set(JSON.stringify(['tool', item.id]), item.id)
    }
  }
  return failures
}

export function observe(
  task: Task,
  snapshot: SessionSnapshot,
  now: number,
  completed?: { turnId: string; outcome: TurnOutcome; usage?: TurnUsage },
): Task {
  if (snapshot.record.id !== task.sessionId) return task
  const stage = task.stages.find(s => s.state === 'running')
  if (!stage?.turnId) return task
  // Most streaming deltas occur before any completion receipt; skip scanning the
  // transcript while the bound turn is still active.
  if (!completed && snapshot.turnId === stage.turnId) return task
  const receipt = snapshot.items.findLast(i => i.kind === 'turn_stats' && i.turnId === stage.turnId)
  // Older engines may omit turn usage. In that case the host can supply a correlated
  // turn_completed event via finish. Session-wide lastOutcome cannot identify a turn.
  const outcome =
    completed?.turnId === stage.turnId ? completed.outcome : receipt?.kind === 'turn_stats' ? receipt.outcome : null
  if (!outcome) return task
  const items = turnItems(snapshot.items, stage.turnId)
  const failures = outstandingFailures(items)
  const evidence = items
    .filter(
      i =>
        (i.kind === 'command' && i.status === 'completed' && i.exitCode === 0) ||
        ((i.kind === 'assistant' || i.kind === 'file_change' || i.kind === 'tool') && i.status === 'completed'),
    )
    .map(i => i.id)
  const usage =
    (completed?.turnId === stage.turnId ? completed.usage : undefined) ??
    (receipt?.kind === 'turn_stats' ? receipt.usage : undefined)
  const counts = Object.values(usage?.models ?? {}).map(m => m.input + m.output + m.cacheRead + m.cacheWrite)
  const tokens =
    counts.length && counts.every(n => Number.isSafeInteger(n) && n >= 0)
      ? counts.reduce((a, b) => a + b, 0)
      : undefined
  return transition(
    task,
    {
      type: 'finish',
      stageId: stage.id,
      turnId: stage.turnId,
      outcome: failures.size ? 'failed' : outcome,
      evidence: [...evidence, ...failures.values()],
      tokens,
    },
    now,
  )
}
