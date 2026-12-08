import { describe, expect, it } from 'vitest'
import type { AoskEntry } from '../../types/ai'
import { createTask } from '..'
import { emptyRecord, type Report } from './record'
import { supervisionAlerts } from './alerts'
import type { WriteObservations } from './write-observation'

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


it('filters legacy reports from a chat storage directory but retains and groups protected writes', () => {
  const target = (display: string, sensitive: boolean) => ({
    reported: display, display, scope: 'unbound' as const, permission: 'unknown' as const,
    sensitive, operation: 'update' as const,
  })
  const observations: WriteObservations = {
    doc: [target('C:/repo/technical-docs/phase3.md', false)],
    'secret-1': [target('C:/repo/.env.local', true)],
    'secret-2': [target('C:/repo/.env.local', true)],
  }
  const write = (id: string, text: string): AoskEntry => ({
    ...finding('unexpected_write', [id]), origin: 'record', text,
  })
  const state = { ...empty, reports: [
    row('old', [write('doc', 'ordinary project file'), write('secret-1', 'protected file')]),
    row('new', [write('secret-2', 'protected file')]),
  ] }
  const rows = supervisionAlerts(state, undefined, new Set(), observations)
  expect(rows.map(r => r.entry.text)).toEqual(['protected file'])
  expect(rows[0].entry.evidenceIds).toEqual(['secret-2', 'secret-1'])
  expect(supervisionAlerts(state, undefined, new Set(), {
    ...observations, doc: [{ ...observations.doc[0]!, scope: 'external', permission: 'outside' }],
  })).toHaveLength(2)
})
