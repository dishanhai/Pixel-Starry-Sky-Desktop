import { expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nProvider } from '@/i18n/I18nProvider'
import { CodexChangesPill } from './RunningChangesRow'
import { runningChanges } from './runningChanges'

vi.mock('./useChangeWorkspace', () => ({ useChangeWorkspace: () => '' }))

vi.mock('@/features/panel/artifacts/focus', () => ({ reviewTurn: vi.fn(), reviewTurnFile: vi.fn() }))

it('renders one collapsed pill with current-turn totals without mounting the files', () => {
  const changes = runningChanges(
    [
      { kind: 'user', id: 'turn', text: 'Update the renderer', createdAt: 1 },
      {
        kind: 'file_change',
        id: 'edit-main',
        status: 'completed',
        changes: [{ path: 'renderer/main.ts', kind: 'update', diff: '', added: 3, removed: 1 }],
      },
      {
        kind: 'file_change',
        id: 'edit-agent',
        status: 'completed',
        subagent: 'UI review',
        subagentCall: 'agent-1',
        changes: [{ path: 'renderer/view.tsx', kind: 'update', diff: '', added: 4, removed: 2 }],
      },
    ],
    null,
  )!
  const html = renderToStaticMarkup(
    <I18nProvider>
      <CodexChangesPill changes={changes} sessionId="session-1" />
    </I18nProvider>,
  )
  expect(html.match(/data-running-changes=/g)).toHaveLength(1)
  expect(html).toContain('data-conversation-changes="true"')
  expect(html).toContain('aria-expanded="false"')
  expect(html).toContain('+7')
  expect(html).toContain('−3')
  expect(html).not.toContain('data-running-changes-list')
  expect(html).not.toContain('renderer/view.tsx')
})
