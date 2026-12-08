import { expect, it } from 'vitest'
import type { Item } from '@pixelsky/protocol'
import { conversationSummaryInput } from './conversationSummary'

const row = (kind: 'user' | 'assistant' | 'tool', text: string): Item => ({ kind, text } as Item)

it('summarizes only visible dialogue body and redacts recognizable credentials', () => {
  const result = conversationSummaryInput([
    row('user', 'API_KEY=private-secret\nKeep this decision.'),
    row('tool', 'do not export this log'),
    row('assistant', 'Will verify tests next.'),
  ])
  expect(result).toEqual({
    transcript: 'User:\nAPI_KEY=[redacted]\nKeep this decision.\n\nAssistant:\nWill verify tests next.',
    partial: false, included: 2, total: 2,
  })
})

it('honors its boundary, keeping the latest text and marking omissions', () => {
  const result = conversationSummaryInput([row('user', 'old'.repeat(100)), row('assistant', 'newest')], 90)
  expect(result).toMatchObject({ partial: true, included: 1, total: 2 })
  expect(result.transcript).toContain('Assistant:\nnewest')
  const oversized = conversationSummaryInput([row('user', '🧪'.repeat(100) + 'tail')], 95)
  expect(oversized.transcript.length).toBeLessThanOrEqual(95)
  expect(oversized.transcript.endsWith('tail')).toBe(true)
  expect(oversized.transcript).not.toMatch(/[\uD800-\uDFFF]/u)
})
