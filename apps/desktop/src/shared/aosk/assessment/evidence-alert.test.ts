import { expect, it } from 'vitest'
import type { Item } from '@pixelsky/protocol'
import { hasReviewTrigger } from './evidence'

it('can review a completed public reply without waiting for another tool item', () => {
  const reply = { kind: 'assistant', id: 'reply', text: 'All checks passed', status: 'completed' } as const satisfies Item
  const rows = [{ id: 'reply', text: reply.text, kind: 'public' }] as const
  expect(hasReviewTrigger([reply], rows)).toBe(true)
  expect(hasReviewTrigger([{ ...reply, status: 'running' }], rows)).toBe(false)
  expect(hasReviewTrigger([reply], [{ ...rows[0], id: 'old' }])).toBe(false)
  expect(hasReviewTrigger([], [{ id: 'approval', text: 'Needs approval', kind: 'approval' }])).toBe(true)
})
