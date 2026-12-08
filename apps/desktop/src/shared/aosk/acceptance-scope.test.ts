import { describe, expect, it } from 'vitest'
import type { Item, SessionSnapshot } from '@pixelsky/protocol'
import { createTask, observe, transition } from './index'
import { acceptedReceipts, exactChecks } from './assessment/acceptance'
import { emptyRecord, type MonitorRecord } from './assessment/record'
import { supervisedAssessment } from './assessment/supervision'

type Command = Extract<Item, { kind: 'command' }>
const goal = 'Acceptance: run `pnpm test`'
const cwd = 'C:/project/A'
const user: Item = { kind: 'user', id: 'u', turnId: 'turn-A', text: goal, createdAt: 1 }
const cmd = (id: string, exitCode: number, extra: Partial<Command> = {}): Command => ({
  kind: 'command',
  id,
  cwd,
  command: 'pnpm test',
  output: '',
  description: null,
  status: exitCode ? 'failed' : 'completed',
  exitCode,
  ...extra,
})
function observed(items: Item[]) {
  const task = createTask({ id: 't', sessionId: 's', goal, now: 1, mode: 'automatic' })
  const running = transition(task, { type: 'dispatch', stageId: task.stages[0].id, turnId: 'turn-A' }, 2)
  return observe(running, { record: { id: 's' }, items } as SessionSnapshot, 3, {
    turnId: 'turn-A',
    outcome: 'completed',
  })
}
async function review(items: Item[], evidenceIds: string[] = ['acceptance-0', 'B']) {
  let record: MonitorRecord = { ...emptyRecord(), task: observed(items) }
  await supervisedAssessment({
    input: { role: 'review', goal, language: 'en', evidence: [] },
    scope: 't',
    items,
    signal: new AbortController().signal,
    current: () => record,
    write: async edit => {
      record = edit(record)
    },
    call: async () => ({
      ok: true,
      version: 1,
      model: 'fixture',
      callId: 'independent-inspection',
      reportedModel: 'fixture',
      usage: null,
      chargeable: false,
      groupId: null,
      entries: [{ origin: 'model', kind: 'decision', text: 'pass', confidence: 1, evidenceIds }],
    }),
  })
  return record.task!
}
describe('scope of acceptance receipts', () => {
  it.each([
    ['directory', {}, { cwd: 'C:/project/B' }],
    ['executor', {}, { subagentCall: 'child-1', subagent: 'reviewer' }],
    ['sibling', { subagentCall: 'child-1' }, { subagentCall: 'child-2' }],
    [
      'shell',
      { wrapper: { shell: 'pwsh', line: 'pwsh -c "pnpm test"', extra: [] } },
      { wrapper: { shell: 'bash', line: "bash -c 'pnpm test'", extra: [] } },
    ],
    ['unreported cwd', { cwd: undefined }, { cwd: undefined }],
    ['unidentified named agent', { subagent: 'worker' }, { subagent: 'worker' }],
  ] as [string, Partial<Command>, Partial<Command>][])(
    'cannot clear a failed receipt with a different or unconfirmed %s',
    async (_, left, right) => {
      const items = [user, cmd('A', 1, left), cmd('B', 0, right)]
      expect(observed(items).state).toBe('failed')
      const oldStage = { ...observed(items).stages[0], state: 'awaiting_verification' as const, evidence: ['B'] }
      expect(exactChecks(oldStage, items)).toEqual([])
      expect((await review(items)).state).toBe('failed')
    },
  )
  it('accepts a positive retry in the same execution scope', async () => {
    const items = [user, cmd('A', 1), cmd('B', 0)]
    expect(observed(items).state).toBe('awaiting_verification')
    expect((await review(items)).state).toBe('completed')
  })
  it('requires both workspace receipts when the same check runs successfully in both', async () => {
    const items = [user, cmd('A', 0), cmd('B', 0, { cwd: 'C:/project/B' })]
    const checks = exactChecks(observed(items).stages[0], items)
    expect(checks.map(c => c.receipt.id).sort()).toEqual(['A', 'B'])
    expect(acceptedReceipts(checks, [])).toEqual([])
    expect((await review(items)).state).toBe('awaiting_verification')
    expect((await review(items, [...checks.map(c => c.id), 'A', 'B'])).state).toBe('completed')
  })
  it('requires a native turn anchor and excludes receipts from later turns', () => {
    const items = [user, cmd('A', 0), { ...user, id: 'u2', turnId: 'turn-B' }, cmd('B', 1)]
    const stage = observed(items).stages[0]
    expect(exactChecks(stage, items).map(c => c.receipt.id)).toEqual(['A'])
    expect(exactChecks(stage, items.slice(1))).toEqual([])
  })
})
