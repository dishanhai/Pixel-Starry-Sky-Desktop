import type { QueuedMessage } from '@pixelsky/protocol'
import { runState } from '@/features/session/live/agentTrace'

export type AgentDisplay = 'running' | 'waiting' | 'done' | 'failed' | 'stopped' | 'queued' | 'unknown'
export function inspectorAgentState(state: string): AgentDisplay {
  if (['needsInput', 'waiting', 'waitingForInput', 'needs_input'].includes(state)) return 'waiting'
  if (
    [
      'running',
      'thinking',
      'inProgress',
      'start',
      'started',
      'async_launched',
      'done',
      'completed',
      'success',
      'failed',
      'error',
      'errored',
      'notFound',
      'not_found',
      'stopped',
      'killed',
      'cancelled',
      'skipped',
      'interrupted',
      'shutdown',
      'pendingInit',
      'pending_init',
      'pending',
      'queued',
    ].includes(state)
  )
    return runState(state)
  return 'unknown'
}
export function inspectorQueue(queue: readonly QueuedMessage[]) {
  return {
    queued: queue.filter(q => q.status === 'queued').length,
    sending: queue.filter(q => (q.status === 'delivering' || q.status === 'dispatching') && !q.delivered).length,
    acknowledged: queue.filter(q => q.delivered && q.status !== 'uncertain').length,
    uncertain: queue.filter(q => q.status === 'uncertain').length,
    failed: queue.filter(q => q.status === 'failed').length,
  }
}
