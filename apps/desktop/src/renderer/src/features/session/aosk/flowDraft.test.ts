import { expect, it } from 'vitest'
import type { AgentMember, Channel } from '../../../../../shared/types/channels'
import { createTask, transition } from '../../../../../shared/aosk'
import { channelDraft } from './flowDraft'
const ch = { id: 'c', scope: 'local', memberIds: ['a', 'b', 'r'] } as Channel
const member = (id: string, projectId = 'p') =>
  ({ kind: 'agent', id, machineId: 'local', config: { machineId: 'local', projectId } }) as AgentMember
const members = [member('a'), member('b'), member('r', 'other')]
const t = createTask({
  id: 't',
  sessionId: 's',
  goal: 'Phase 1: inspect\nPhase 2: implement\n独立审查',
  now: 1,
  mode: 'staged',
})
it('hands a DAG to explicit project members, preserving gates and a distinct native reviewer', () => {
  const draft = channelDraft(t, ch, members, 'p', ['a', 'b'])
  expect(draft).toMatchObject({ type: 'create', isolate: true, brief: { goal: t.spec.instruction } })
  expect(draft.steps![1].deps).toEqual([t.stages[0].id])
  const review = draft.steps!.at(-1)!
  expect(review.kind).toBe('review')
  expect(review.memberId).not.toBe(draft.steps![1].memberId)
  expect(review.deps).toEqual([t.stages[1].id])
  expect(draft.steps!.every(s => s.gate)).toBe(true)
})
it('rejects external, archived, and already dispatched work and budgets the target cannot enforce', () => {
  expect(() => channelDraft(t, { ...ch, scope: 'team' }, members, 'p', ['a', 'b'])).toThrow()
  expect(() => channelDraft(t, { ...ch, archivedAt: 10 }, members, 'p', ['a', 'b'])).toThrow()
  expect(() => channelDraft(t, ch, members, 'p', ['a', 'r'])).toThrow()
  expect(() => channelDraft({ ...t, budget: 100 }, ch, members, 'p', ['a', 'b'])).toThrow()
  expect(() =>
    channelDraft(transition(t, { type: 'dispatch', stageId: t.stages[0].id }, 2), ch, members, 'p', ['a', 'b']),
  ).toThrow()
})
