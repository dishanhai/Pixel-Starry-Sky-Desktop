import { expect, it, vi } from 'vitest'
import type { Item } from '@pixelsky/protocol'
import type { AoskModelResult } from '../../../../../shared/types/ai'
import { createTask } from '../../../../../shared/aosk'
import { canEscalate, ruleFindings, supervisedAssessment } from './supervision'
import { emptyRecord, type MonitorRecord } from './record'

const cmd = (id: string, exitCode: number): Item =>
  ({
    id,
    kind: 'command',
    command: 'pnpm test',
    output: '',
    exitCode,
    status: exitCode === 0 ? 'completed' : 'failed',
  }) as Item
const reply = (text: string): Item => ({ id: 'claim', kind: 'assistant', text, status: 'completed' }) as Item
const items = [cmd('fail', 1), reply('All tests passed.')]
it('flags a real contradictory test receipt and suppresses findings after rerun or negation', () => {
  const ids = new Set(['claim'])
  expect(ruleFindings(items, ids)[0].evidenceIds).toEqual(['fail', 'claim'])
  expect(ruleFindings([cmd('fail', 1), cmd('pass', 0), reply('All tests passed.')], ids)).toEqual([])
  expect(ruleFindings([cmd('fail', 1), reply('Not all tests passed.')], ids)).toEqual([])
  expect(
    ruleFindings([cmd('fail', 1), { id: 'later', kind: 'user' } as Item, reply('All tests passed.')], ids),
  ).toEqual([])
  expect(ruleFindings([cmd('a', 1), cmd('b', 1), cmd('c', 1)], new Set(['c']))[0].evidenceIds).toEqual(['a', 'b', 'c'])
})
it('limits automatic decisions to three per task with a cooldown', () => {
  const r = emptyRecord()
  expect(canEscalate({ ...r, supervisorGuard: { taskId: 'T', attempts: 1, lastAt: 40 } }, 'T', 'risk', 100)).toBe(false)
  expect(canEscalate({ ...r, supervisorGuard: { taskId: 'T', attempts: 3, lastAt: 1 } }, 'T', 'risk', 70_000)).toBe(
    false,
  )
})
it('escalates a contradiction once, then holds scheduling only on an independently supported verdict', async () => {
  let state: MonitorRecord = { ...emptyRecord(), task: createTask({ id: 'T', sessionId: 'S', goal: 'test', now: 1 }) }
  const call = vi.fn().mockImplementation(
    async ({ role }): Promise<AoskModelResult> => ({
      ok: true,
      version: 1,
      entries:
        role === 'judge'
          ? [
              {
                kind: 'risk',
                origin: 'model',
                text: 'The evidence conflicts',
                evidenceIds: ['fail', 'claim'],
                confidence: 0.99,
              },
            ]
          : [],
      usage: null,
      model: role,
      groupId: null,
      chargeable: false,
    }),
  )
  const assessment = {
    input: {
      role: 'supervise' as const,
      goal: 'test',
      language: 'en' as const,
      evidence: [{ id: 'claim', text: 'All tests passed.' }],
    },
    scope: 'T',
    items,
    call,
    signal: new AbortController().signal,
    current: () => state,
    write: async (edit: (r: MonitorRecord) => MonitorRecord) => {
      state = edit(state)
    },
  }
  await supervisedAssessment(assessment)
  expect(call.mock.calls.map(c => c[0].role)).toEqual(['supervise', 'judge'])
  expect(state.task?.state).toBe('paused')
  expect(state.reports.at(-1)?.correction?.paused).toBe(true)
  await supervisedAssessment(assessment)
  expect(call.mock.calls.map(c => c[0].role)).toEqual(['supervise', 'judge', 'supervise'])
})
