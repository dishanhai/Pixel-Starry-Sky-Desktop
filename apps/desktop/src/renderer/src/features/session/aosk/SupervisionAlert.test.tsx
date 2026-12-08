import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { emptyRecord, type Report } from './record'
import { SupervisionAlert } from './SupervisionAlert'
import { alertKey } from '../../../../../shared/aosk/assessment/alerts'

vi.mock('@/features/search/navigation', () => ({ navigateToItem: vi.fn() }))
vi.mock('@/i18n/core', () => ({ tr: (key: string) => key }))

describe('AOSK conversation alert', () => {
  const report: Report = {
    role: 'supervise', id: 'r', taskId: 'session', goal: 'Package a test build',
    userItemId: 'u', at: 2, model: 'monitor', usage: null,
    entries: [{
      kind: 'risk', origin: 'model', confidence: 0.98,
      text: 'The report says full acceptance passed, but the test receipt contains failures.',
      evidenceIds: ['runner-1', 'goal'],
      finding: {
        category: 'defensive_report', severity: 'high', impact: 'Unverified release',
        recommendation: 'Report the build as a test build and list failed checks.', needsUser: false,
      },
    }],
  }
  it('shows evidence and a corrective suggestion inside the active conversation', () => {
    const data = { ...emptyRecord(), reports: [report] }
    const html = renderToStaticMarkup(<SupervisionAlert id="active" record={data} userItemId="u" />)
    expect(html).toContain('aria-live="polite"')
    expect(html).toContain(report.entries[0].text)
    expect(html).toContain('runner-1')
    expect(html).toContain('Report the build as a test build')
    expect(renderToStaticMarkup(<SupervisionAlert id="other" record={data} userItemId="next" />)).toBe('')
  })

  it('does not return an acknowledged warning as a model receipt after remounting', () => {
    const record = { ...emptyRecord(), reports: [report] }
    const acknowledged = new Set([alertKey(record, report, report.entries[0])])
    const html = renderToStaticMarkup(
      <SupervisionAlert id="active" record={record} userItemId="u" initialAcknowledgements={acknowledged} />,
    )
    expect(html).toBe('')
    const updated: Report = { ...report, entries: [{
      ...report.entries[0], finding: { ...report.entries[0].finding!, severity: 'critical' },
    }] }
    expect(renderToStaticMarkup(
      <SupervisionAlert id="active" record={{ ...record, reports: [updated] }} userItemId="u" initialAcknowledgements={acknowledged} />,
    )).toContain('aosk.alert.title')
  })
})

it('shows a quiet model receipt for low risk and pending findings without a warning banner', () => {
  const low: Report = {
    role: 'supervise', id: 'low', taskId: 'session', goal: 'Check work',
    userItemId: 'u', model: 'gpt-6.2-sol', reportedModel: 'gpt-6.2-sol', at: 2, usage: null,
    entries: [{
      kind: 'risk', origin: 'model', confidence: 1, text: 'One regression still needs a run.',
      evidenceIds: ['runner-1'],
      finding: { category: 'quality', severity: 'low', impact: '', recommendation: '', needsUser: false },
    }],
  }
  const record = { ...emptyRecord(), reports: [low] }
  const html = renderToStaticMarkup(<SupervisionAlert id="s" record={record} userItemId="u" />)
  expect(html).toContain('aosk.receipt.title')
  expect(html).toContain(low.entries[0].text)
  expect(html).toContain('gpt-6.2-sol')
  expect(html).not.toContain('aosk.alert.title')
  const historical = { ...low, reportedModel: undefined }
  const old = renderToStaticMarkup(<SupervisionAlert id="s" record={{ ...record, reports: [historical] }} userItemId="u" />)
  expect(old).not.toContain('gpt-6.2-sol')
  expect(old).toContain('aoskRoute.modelUnknown')
  const rejected = { ...historical, model: '模型未回报', entries: [{ ...low.entries[0], kind: 'failure' as const, origin: 'record' as const }] }
  expect(renderToStaticMarkup(<SupervisionAlert id="s" record={{ ...record, reports: [rejected] }} userItemId="u" />)).toBe('')
  expect(renderToStaticMarkup(<SupervisionAlert id="s" record={record} userItemId="other" />)).toBe('')
})
