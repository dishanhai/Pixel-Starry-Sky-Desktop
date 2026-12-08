import { it, expect, vi } from 'vitest'
import type { Item } from '@pixelsky/protocol'
import { createTask, transition, type Mode } from '../../../../../shared/aosk'
import type { AoskModelResult } from '../../../../../shared/types/ai'
import { supervisedAssessment } from './supervision'
import { emptyRecord, type MonitorRecord } from './record'

const evidence = {
  id: 'command-1',
  kind: 'command',
  command: 'pnpm test',
  cwd: '/repo',
  exitCode: 0,
  status: 'completed',
  output: 'Test passed',
} as Item
const visibleClaim = { id: 'claim', kind: 'assistant', text: 'I ran the tests.', status: 'completed' } as Item
const approve = {
  kind: 'decision' as const,
  text: 'criterion met',
  evidenceIds: ['acceptance-0', 'command-1'],
  confidence: 0.96,
  origin: 'model' as const,
}
const req = {
  role: 'review' as const,
  goal: 'Acceptance: `pnpm test` exits 0',
  language: 'en' as const,
  evidence: [{ id: 'command-1', text: 'pnpm test: 0' }],
}
async function review(mode: Mode, items: Item[], entries = [approve], goal = req.goal,
  receipt: { callId?: string; reportedModel: string | null } = { callId: 'independent-call', reportedModel: 'reviewer' }) {
  let task = createTask({ id: 'task', sessionId: 's', goal, now: 1, mode })
  const stageId = task.stages[0].id
  task = transition(task, { type: 'dispatch', stageId, turnId: 'turn' }, 2)
  task = transition(
    task,
    { type: 'finish', stageId, turnId: 'turn', outcome: 'completed', evidence: items.map(i => i.id) },
    3,
  )
  let state: MonitorRecord = { ...emptyRecord(), task }
  const call = vi.fn(
    async (): Promise<AoskModelResult> => ({
      ok: true,
      version: 1,
      entries,
      model: 'reviewer',
      requestedModel: 'reviewer',
      ...receipt,
      usage: null,
      chargeable: false,
      groupId: null,
    }),
  )
  await supervisedAssessment({
    input: { ...req, goal },
    scope: 'task',
    items: [{ kind: 'user', id: 'user', text: goal, turnId: 'turn', createdAt: 1 }, ...items],
    signal: new AbortController().signal,
    call,
    current: () => state,
    write: async edit => {
      state = edit(state)
    },
  })
  return state.task!
}
it('completes a stage only when automatic control, successful command receipt, and explicit independent coverage coincide', async () => {
  const task = await review('automatic', [evidence])
  expect(task.state).toBe('completed')
  expect(task.stages[0].review?.model).toBe('reviewer')
  expect(task.stages[0].evidence).toEqual(['command-1'])
})
it('leaves uncertain, subjective, partial, or human-controlled acceptance pending', async () => {
  for (const result of await Promise.all([
    review('staged', [evidence]),
    review('hybrid', [evidence]),
    review('automatic', [visibleClaim]),
    review('automatic', [evidence], []),
    review('automatic', [evidence], [{ ...approve, confidence: 0.4 }]),
    review(
      'automatic',
      [evidence],
      [approve],
      'Acceptance: `pnpm test` exits 0\nAcceptance: verify the image visually',
    ),
  ]))
    expect(result.state).toBe('awaiting_verification')
})

it('separates a completed, linked independent call from proof about the model that ran it', async () => {
  const receipt = { callId: 'independent-call', reportedModel: null }
  const ordinary = await review('automatic', [evidence], [approve], req.goal, receipt)
  expect(ordinary.state).toBe('completed')
  expect(ordinary.stages[0].review).toMatchObject({ model: null, callId: 'independent-call', evidence: ['command-1'] })
  expect((await review('automatic', [evidence], [approve], req.goal, { reportedModel: 'alias' })).state).toBe('awaiting_verification')
  expect((await review('automatic', [evidence], [approve],
    'Must verify that a different model did the review.\n' + req.goal, receipt)).state).toBe('awaiting_verification')
})
