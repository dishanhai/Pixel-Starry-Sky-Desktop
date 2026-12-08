import { expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nProvider } from '@/i18n/I18nProvider'
import { AoskRoutes, type useAoskRoutes } from './AoskRoutes'
import { routeId, type RoleRoute } from './aosk/routePolicy'

vi.mock('@/features/settings/models/useCommitChannels', () => ({ useCommitChannels: vi.fn() }))
vi.mock('@/features/panel/git/AiCommit', () => ({ channelRequest: vi.fn(), problemText: vi.fn() }))
vi.mock('@/features/account/platform', () => ({ platformModels: vi.fn() }))
vi.mock('@/features/settings/aiCommit', () => ({ useAiCommitSettings: vi.fn() }))

it('renders one model picker for all roles while keeping per-role receipts', () => {
  const selected: RoleRoute = { source: 'codex', model: 'shared-model' }
  const receipt = { source: 'Codex', requestedModel: selected.model, reportedModel: null, inTokens: 5, outTokens: 2, elapsed: 31 }
  const routes: ReturnType<typeof useAoskRoutes> = {
    assess: vi.fn(), bind: vi.fn(), bindingKey: '', change: vi.fn(), choice: routeId(selected),
    label: route => route.model, available: [selected], selected, saveIssue: false,
    receipts: { intent: receipt, supervise: receipt },
  }
  const html = renderToStaticMarkup(<I18nProvider><AoskRoutes routes={routes} /></I18nProvider>)
  expect(html.match(/aria-haspopup="listbox"/g)).toHaveLength(1)
  expect(html.match(/31 ms/g)).toHaveLength(2)
})
