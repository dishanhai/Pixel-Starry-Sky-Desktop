import { expect, it } from 'vitest'
import { incidentLevel, observeReport, type SupervisionIncident } from './incidents'
import type { Report } from './record'
import type { AoskEntry } from '../../types/ai'

const finding = (evidenceId: string): AoskEntry => ({
  kind: 'risk', origin: 'record', confidence: 1, text: 'workspace write', evidenceIds: [evidenceId],
  finding: { category: 'unexpected_write', severity: 'high', impact: '', recommendation: '', needsUser: false },
  write: { reported: '/outside/a.md', display: '/outside/a.md', actual: '/outside/a.md', key: '/outside/a.md',
    scope: 'external', permission: 'outside', operation: 'update', sensitive: false },
})
const report = (index: number, entry = finding('event-' + index)): Report => ({
  id: 'report-' + index, role: 'supervise', goal: 'Audit scope', at: 5000 + index, model: 'L0', usage: null,
  taskId: 'session', userItemId: 'u', entries: [entry],
})

it('treats a scoped pending corrective action as important even when the model uses medium severity', () => {
  const assessment = { title: 'Repeat check', category: 'quality', severity: 'medium', relevance: 'in_scope',
    needsCorrection: true, needsUser: false, nextAction: 'Repeat the authorized check', status: 'action_required' } as const
  const entry = { ...finding('failed-check'), origin: 'model' as const, write: undefined, finding: undefined, assessment }
  expect(incidentLevel(entry)).toBe(2)
  expect(incidentLevel({ ...entry, assessment: { ...assessment, relevance: 'uncertain' } })).toBe(1)
})

it('groups 100 distinct executions and ignores a replay without losing their receipts', () => {
  const first = performance.now()
  const events = Array.from({ length: 100 }, (_, i) => report(i))
  const rows = events.reduce<SupervisionIncident[]>((incidents, row) => observeReport(incidents, row), [])
  expect(observeReport(rows, { ...events[99]!, id: 'replayed' })).toEqual(rows)
  expect(rows).toMatchObject([{ count: 100, firstAt: 5000, lastAt: 5099, state: 'detected' }])
  expect(rows[0]!.refs).toHaveLength(100)
  console.info('AOSK aggregated 100 events in', Math.round((performance.now() - first) * 10) / 10, 'ms')
})

it('keeps a risk upgrade and a changed permission distinct and reopens a resolved issue', () => {
  const first = observeReport([], report(0))
  const next = finding('new')
  const severe = { ...next, write: { ...next.write!, sensitive: true } }
  const authorized = { ...next, write: { ...next.write!, permission: 'granted' as const, sensitive: true } }
  const combined = observeReport(observeReport(first, report(1, severe)), report(2, authorized))
  expect(combined.map(x => x.level)).toEqual([2, 3, 3])
  expect(observeReport([{ ...first[0]!, state: 'resolved' }], report(3)).map(i => i.state)).toEqual(['resolved', 'detected'])
  expect(observeReport(first, { ...report(4), at: first[0]!.lastAt + 31 * 60 * 1000 })).toHaveLength(2)
  expect(observeReport(first, { ...report(4), userItemId: 'different' })).toHaveLength(2)
})
