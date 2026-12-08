import { describe, expect, it } from 'vitest'
import type { AoskEntry } from '../../types/ai'
import { createTask } from '..'
import { emptyRecord, type Report } from './record'
import { supervisionAlerts } from './alerts'

const finding = (category: string, refs = ['item-1'], confidence = 0.9): AoskEntry => ({
  kind: 'risk', origin: 'model', text: category, confidence, evidenceIds: refs,
  finding: { category, severity: 'medium', impact: '', recommendation: '', needsUser: false },
})
const row = (id: string, entries: AoskEntry[], extra: Partial<Report> = {}): Report => ({
  id, at: 2, role: 'supervise', goal: 'ship', model: 'monitor', usage: null, entries,
  taskId: 'task', planRevision: 1, ...extra,
})
const task = createTask({ id: 'task', sessionId: 'session', goal: 'ship', now: 1 })
const empty = { ...emptyRecord(), task }

describe('conversation supervision alerts', () => {
  it('prioritizes drift and evasive reporting and deduplicates replayed reports', () => {
    const drift = finding('goal_drift'), defensive = finding('defensive_report')
    const risk = finding('risk')
    risk.finding!.severity = 'critical'
    const state = { ...empty, reports: [row('old', [drift]), row('now', [defensive, drift, risk])] }
    const notices = supervisionAlerts(state, undefined, new Set())
    expect(notices.map(x => x.entry.text)).toEqual(['risk', 'goal_drift', 'defensive_report'])
    expect(notices[1].report.id).toBe('now')
    expect(supervisionAlerts(state, undefined, new Set([notices[1].key])).map(x => x.entry.text))
      .toEqual(['risk', 'defensive_report'])
  })
  it('suppresses unsupported, low-confidence and other task or plan findings', () => {
    const reports = [
      row('goal-only', [finding('goal_drift', ['goal', 'aosk-plan-1'])]),
      row('low', [finding('goal_drift', ['item'], 0.3)]),
      row('old-task', [finding('goal_drift')], { taskId: 'other' }),
      row('old-plan', [finding('defensive_report')], { planRevision: 0 }),
    ]
    expect(supervisionAlerts({ ...empty, reports }, undefined, new Set())).toEqual([])
  })
  it('keeps non-task alerts bound to the user turn', () => {
    const reports = [row('a', [finding('goal_drift')], { taskId: 'session', userItemId: 'user-1' })]
    expect(supervisionAlerts({ ...emptyRecord(), reports }, 'user-2', new Set())).toEqual([])
    expect(supervisionAlerts({ ...emptyRecord(), reports }, 'user-1', new Set())).toHaveLength(1)
  })
})
