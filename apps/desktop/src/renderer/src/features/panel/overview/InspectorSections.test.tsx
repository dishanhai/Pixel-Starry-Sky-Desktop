import { expect, it } from 'vitest'
import type { QueuedMessage } from '@pixelsky/protocol'
import { inspectorAgentState, inspectorQueue } from './inspectorModel'

const item = (status: QueuedMessage['status'], delivered = false) => ({ status, delivered }) as QueuedMessage

it('does not count unconfirmed deliveries as acknowledged or local queue items as sent', () => {
  expect(
    inspectorQueue([
      item('queued'),
      item('delivering'),
      item('running', true),
      item('uncertain', true),
      item('failed'),
    ]),
  ).toEqual({ queued: 1, sending: 1, acknowledged: 1, uncertain: 1, failed: 1 })
})

it('distinguishes an observed wait, a failed child and an unrecognized state', () => {
  expect(inspectorAgentState('needsInput')).toBe('waiting')
  expect(inspectorAgentState('error')).toBe('failed')
  expect(inspectorAgentState('future_engine_state')).toBe('unknown')
})
