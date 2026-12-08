import { expect, it } from 'vitest'
import { createTask, transition, nextStage, isTask, type EditPlan, type Task } from './index'

const task = () => createTask({ id: 't', sessionId: 's', goal: 'Phase 1: audit\nPhase 2: build', now: 1 })
const edit = (t: Task, edit: EditPlan) => transition(t, { type: 'editPlan', revision: t.revision, edit }, 2)
it('adopts reviewed titles on an undispatched explicit plan, retaining distinct ids even with duplicate titles', () => {
  const t = task()
  const next = transition(t, { type: 'adoptPlan', titles: ['review', 'review', 'verify'] }, 2)
  expect(next.stages.map(s => s.id)).toEqual(['p2-s1', 'p2-s2', 'p2-s3'])
  expect(next.stages[2].dependsOn).toEqual(['p2-s2'])
  expect(next.spec).toBe(t.spec)
  expect(transition(next, { type: 'adoptPlan', titles: ['review', 'review', 'verify'] }, 3)).toBe(next)
  const running = transition(next, { type: 'dispatch', stageId: 'p2-s1' }, 3)
  expect(transition(running, { type: 'adoptPlan', titles: ['unrelated'] }, 4)).toBe(running)
})
it('requires an independent review receipt bound to the stage evidence when requested', () => {
  let t = createTask({ id: 't', sessionId: 's', goal: '修复并独立审查', now: 1 })
  const stageId = t.stages[0].id
  t = transition(t, { type: 'dispatch', stageId, turnId: 'turn' }, 2)
  t = transition(t, { type: 'finish', stageId, turnId: 'turn', outcome: 'completed', evidence: ['check'] }, 3)
  const verify = { type: 'verify', stageId, evidence: ['check'] } as const
  expect(transition(t, { ...verify, evidence: ['check'] }, 4)).toBe(t)
  expect(
    transition(
      t,
      { type: 'reviewReceipt', stageId, model: 'reviewer', callId: 'call', reportId: 'report', evidence: ['elsewhere'] },
      4,
    ),
  ).toBe(t)
  t = transition(t, { type: 'reviewReceipt', stageId, model: 'reviewer', callId: 'call', reportId: 'report', evidence: ['check'] }, 4)
  expect(transition(t, { ...verify, evidence: ['check'] }, 5).state).toBe('completed')
})
it('splits pending work, preserves downstream references, and merges it back', () => {
  const t = task()
  const split = edit(t, { op: 'split', stageId: 'p1-s1', titles: ['read', 'measure'] })
  expect(split.stages.map(s => s.dependsOn)).toEqual([[], ['p2-part1'], ['p1-s1']])
  expect(split.plans[0].stages).toHaveLength(2)
  const merged = edit(split, { op: 'merge', stageId: 'p2-part1', nextId: 'p1-s1' })
  expect(merged.stages.map(s => s.dependsOn)).toEqual([[], ['p1-s1']])
  expect(merged.stages[0].acceptance).toContain('Phase 1: audit')
  expect(isTask(merged)).toBe(true)
})
it('chooses independent ready preparation by priority and rejects a stale editor revision', () => {
  const added = edit(task(), { op: 'insert', title: 'prepare fixtures', after: null })
  const stageId = added.stages.at(-1)!.id
  const changed = edit(added, { op: 'configure', stageId, priority: 5, resources: ['fixture.json'] })
  expect(nextStage(changed)?.id).toBe(stageId)
  expect(changed.plans.at(-1)?.stages.at(-1)?.resources).toEqual(['fixture.json'])
  expect(
    transition(changed, { type: 'editPlan', revision: 1, edit: { op: 'insert', title: 'duplicate', after: null } }, 3),
  ).toBe(changed)
})
it('skips only explicitly optional pending work and reconnects its dependent stages', () => {
  const t = createTask({
    id: 't',
    sessionId: 's',
    now: 1,
    goal: 'Phase 1: read\nPhase 2: [optional] summarize\nPhase 3: verify',
    strategy: 'phased',
  })
  expect(edit(t, { op: 'skip', stageId: t.stages[0].id })).toBe(t)
  const changed = edit(t, { op: 'skip', stageId: t.stages[1].id })
  expect(changed.stages.map(s => s.id)).toEqual([t.stages[0].id, t.stages[2].id])
  expect(changed.stages[1].dependsOn).toEqual([t.stages[0].id])
  expect(changed.plans[0].stages).toHaveLength(3)
})
it('permits alternate routes only for a failed stage and never retries a bound dispatch on transport uncertainty', () => {
  const t = task(),
    stageId = t.stages[0].id
  const sending = transition(t, { type: 'dispatch', stageId }, 2)
  const bound = transition(sending, { type: 'bind', stageId, turnId: 'turn' }, 3)
  expect(transition(bound, { type: 'dispatchRejected', stageId }, 4)).toBe(bound)
  const rejected = transition(sending, { type: 'dispatchRejected', stageId }, 3)
  const alternate = edit(rejected, { op: 'alternate', stageId, instruction: 'use another test harness' })
  expect(nextStage(alternate)?.title).toBe('use another test harness')
  expect(alternate.stages[0].acceptance).toEqual(t.stages[0].acceptance)
})
