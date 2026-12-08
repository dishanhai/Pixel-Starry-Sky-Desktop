import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { emptyRecord, type Report } from './record'
import { SupervisionAlert } from './SupervisionAlert'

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
})
