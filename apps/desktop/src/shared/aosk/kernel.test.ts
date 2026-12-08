import { describe, expect, it } from 'vitest'
import type { SessionSnapshot } from '@pixelsky/protocol'
import { createTask, isTask, nextStage, observe, planCandidates, transition } from './index'

const goal = 'Phase 1: inspect\nPhase 2: implement'
const task = () => createTask({ id: 't', sessionId: 's', now: 1, goal, mode: 'staged', budget: 100 })
function running() {
  const t = task()
  return transition(t, { type: 'dispatch', stageId: t.stages[0].id, turnId: 'turn' }, 2)
}
const finish = {
  type: 'finish',
  stageId: 'p1-s1',
  turnId: 'turn',
  evidence: ['cmd1'],
  outcome: 'completed',
  tokens: 80,
} as const
describe('AOSK task receipts', () => {
  it('routes simple inputs to one turn and preserves explicit phase boundaries and the original text', () => {
    expect(planCandidates(task().spec)[0].strategy).toBe('phased')
    expect(planCandidates(task().spec, 30, 'economy')[0].strategy).toBe('direct')
    expect(planCandidates(task().spec, 30, 'economy')[0].budgetPressure).toBe(true)
    expect(task().stages[1].dependsOn).toEqual(['p1-s1'])
    expect(task().spec.original).toBe(goal)
    expect(createTask({ id: 't', sessionId: 's', now: 1, goal: 'explain this line' }).stages).toHaveLength(1)
  })
  it('does not accept an unrelated or duplicate receipt or fabricated evidence', () => {
    const t = running()
    expect(transition(t, { ...finish, evidence: [], turnId: 'another' }, 3)).toBe(t)
    const finished = transition(t, { ...finish, evidence: [...finish.evidence] }, 3)
    expect(finished.state).toBe('awaiting_verification')
    expect(finished.spent).toBe(80)
    expect(transition(finished, { ...finish, evidence: ['cmd1'] }, 4)).toBe(finished)
    expect(transition(finished, { type: 'verify', stageId: 'p1-s1', evidence: ['wrong'] }, 4)).toBe(finished)
    const verified = transition(finished, { type: 'verify', stageId: 'p1-s1', evidence: ['cmd1'] }, 4)
    expect(verified.state).toBe('paused')
    const ready = transition(verified, { type: 'resume' }, 5)
    expect(nextStage(ready)?.id).toBe('p1-s2')
    expect(nextStage(transition(ready, { type: 'budget', tokens: 80 }, 6))).toBeUndefined()
    const changed = transition(ready, { type: 'replan', goal: 'adjust final deliverable' }, 6)
    expect(changed.stages[0]).toBe(ready.stages[0])
    expect(changed.plans.length).toBe(2)
    expect(isTask(JSON.parse(JSON.stringify(changed)))).toBe(true)
  })
  it('fences dispatch on pause and still accepts in-flight receipts', () => {
    const paused = transition(running(), { type: 'pause' }, 2)
    expect(paused.stages[0].state).toBe('running')
    const observed = transition(paused, { ...finish, evidence: ['cmd1'] }, 3)
    expect(observed.state).toBe('paused')
    expect(transition(observed, { type: 'resume' }, 4).state).toBe('awaiting_verification')
  })
  it('keeps logical cancellation while observing an already dispatched turn', () => {
    const t = task()
    const stageId = t.stages[0].id
    let cancelled = transition(transition(t, { type: 'dispatch', stageId }, 2), { type: 'cancel' }, 3)
    cancelled = transition(cancelled, { type: 'bind', stageId, turnId: 'late-turn' }, 4)
    expect(cancelled.state).toBe('cancelled')
    expect(cancelled.stages[0].turnId).toBe('late-turn')
    cancelled = transition(
      cancelled,
      { type: 'finish', stageId, turnId: 'late-turn', outcome: 'interrupted', evidence: [], tokens: 4 },
      5,
    )
    expect(cancelled.state).toBe('cancelled')
    expect(cancelled.spent).toBe(4)
    expect(nextStage(cancelled)).toBeUndefined()
  })
  it('restores only when no later external dispatch could be repeated', () => {
    const t = transition(task(), { type: 'checkpoint' }, 2)
    const r = transition(t, { type: 'dispatch', stageId: 'p1-s1' }, 3)
    const restore = { type: 'restore', checkpointId: t.checkpoints[0].id } as const
    expect(transition(r, restore, 4)).toBe(r)
    const changed = transition(t, { type: 'replan', goal: 'new goal' }, 3)
    expect(transition(changed, restore, 4).spec.goal).toBe(goal)
    expect(isTask({ ...t, schemaVersion: 2 })).toBe(false)
    expect(isTask({ ...t, stages: [{ ...t.stages[0], dependsOn: ['missing'] }] })).toBe(false)
  })
  it('correlates by session and turn, counting real usage even when command fails', () => {
    const t = running()
    // Only the fields this projection consumes; all test receipts are synthetic.
    const snapshot = {
      record: { id: 's' },
      items: [
        { kind: 'user', id: 'user', turnId: 'turn' },
        { kind: 'command', id: 'bad', status: 'completed', exitCode: 1 },
        {
          kind: 'turn_stats',
          id: 'stats',
          turnId: 'turn',
          outcome: 'completed',
          usage: { models: { test: { input: 3, output: 2, cacheRead: 1, cacheWrite: 1 } } },
        },
      ],
    } as SessionSnapshot
    expect(observe(t, { ...snapshot, items: [] }, 3)).toBe(t)
    const failed = observe(t, snapshot, 3)
    expect(failed.state).toBe('failed')
    expect(failed.spent).toBe(7)
    const recovered = observe(
      t,
      {
        ...snapshot,
        items: [
          ...snapshot.items,
          {
            kind: 'command',
            id: 'retry-cmd',
            command: 'test',
            description: null,
            status: 'completed',
            exitCode: 0,
            output: 'pass',
          },
        ].map(i => (i.kind === 'command' ? { ...i, command: 'test', cwd: '/repo' } : i)) as SessionSnapshot['items'],
      },
      4,
    )
    expect(recovered.state).toBe('awaiting_verification')
    const retry = transition(failed, { type: 'retry' }, 4)
    expect(transition(retry, { type: 'dispatch', stageId: 'p1-s1', turnId: 'turn' }, 5)).toBe(retry)
    expect(transition(retry, { type: 'dispatch', stageId: 'p1-s1', turnId: 'new' }, 5).stages[0].attempt).toBe(2)
  })
})
