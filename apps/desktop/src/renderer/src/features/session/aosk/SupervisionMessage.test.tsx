import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import { I18nProvider } from '@/i18n/I18nProvider'
import { SupervisionMessage } from './SupervisionMessage'

vi.mock('@/features/machines/store', () => ({ machineOf: () => 'local' }))
vi.mock('@/features/search/navigation', () => ({ navigateToItem: vi.fn() }))
vi.mock('@/features/engine', () => ({ useEngineState: (select: (s: unknown) => unknown) => select({
  snapshots: { s: { record: { engine: 'codex', permissionMode: 'plan' }, items: [{ kind: 'user', id: 'current' }] } },
}) }))
afterEach(() => vi.unstubAllGlobals())

it('puts the available corrective action before the report and evidentiary detail', () => {
  vi.stubGlobal('window', { pixelsky: { aosk: {} } })
  const html = renderToStaticMarkup(<I18nProvider><SupervisionMessage sessionId="s" item={{
    kind: 'aosk', id: 'r', role: 'supervise', at: 1, level: 2, needsCorrection: true, userItemId: 'current',
    text: 'An observed regression.', evidenceIds: ['check'],
  }} /></I18nProvider>)
  expect(html).toMatch(/data-supervision-actions[^>]*><button[^>]*bg-primary/)
  expect(html.indexOf('data-supervision-actions')).toBeLessThan(html.indexOf('An observed regression.'))
  expect(html.indexOf('<details')).toBeGreaterThan(html.indexOf('An observed regression.'))
})

it('keeps historical findings visible but does not offer actions in a later turn', () => {
  vi.stubGlobal('window', { pixelsky: { aosk: {} } })
  const html = renderToStaticMarkup(<I18nProvider><SupervisionMessage sessionId="s" item={{
    kind: 'aosk', id: 'old', role: 'supervise', at: 1, level: 2, needsCorrection: true, userItemId: 'earlier',
    text: 'Historical evidence remains visible.', evidenceIds: ['check'],
  }} /></I18nProvider>)
  expect(html).toContain('Historical evidence remains visible.')
  expect(html).not.toContain('data-supervision-actions')
})
