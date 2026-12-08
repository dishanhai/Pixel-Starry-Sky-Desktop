import { afterAll, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { AgentRun } from '@pixelsky/protocol'
import { I18nProvider } from '@/i18n/I18nProvider'
import { AgentTracePanel } from './AgentTracePanel'

vi.hoisted(() => {
  vi.stubGlobal('window', { addEventListener: () => {} })
  vi.stubGlobal('self', globalThis)
})

vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(),
  useSyncExternalStore: (_subscribe: unknown, snapshot: () => unknown) => snapshot(),
}))

afterAll(() => vi.unstubAllGlobals())

const agent: AgentRun = {
  id: 'a1',
  label: 'classic_p1',
  type: 'Codex',
  model: 'gpt-6-luna',
  effort: 'medium',
  state: 'running',
  startedAt: 1,
  durationMs: 0,
  tokens: 0,
  toolCalls: 0,
  phase: null,
  prompt: '',
  result: '',
  toolUseId: null,
}

function render(focus: string | null, effort: AgentRun['effort'], modelSource?: AgentRun['modelSource']): string {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined })
  return renderToStaticMarkup(
    <I18nProvider>
      <AgentTracePanel
        sessionId="trace-test"
        runs={{ workflows: [], agents: [{ ...agent, effort, modelSource }] }}
        focus={focus}
        onFocus={() => {}}
        onClose={() => {}}
      />
    </I18nProvider>,
  )
}

describe('AgentTracePanel effort', () => {
  it('shows the actual tier on the list and beside the detail title', () => {
    expect(render(null, 'medium')).toContain('gpt-6-luna · Medium')
    expect(render(agent.id, 'medium')).toMatch(/classic_p1<\/span><span[^>]*>Medium<\/span>/)
  })

  it('labels confirmed dispatches in the list and beside the effort, without marking unconfirmed matches', () => {
    expect(render(null, 'medium', 'agnes')).toContain('data-agent-source="agnes"')
    expect(render(agent.id, 'medium', 'agnes')).toMatch(/Medium<\/span><span data-agent-source="agnes"/)
    const match = render(agent.id, 'medium', 'agnes-match')
    expect(match).toContain('data-agent-source="agnes-match"')
    expect(match).not.toContain('data-agent-source="agnes"')
    const rejected = render(agent.id, 'medium', 'agnes-unadopted')
    expect(rejected).toContain('data-agent-source="agnes-unadopted"')
    expect(rejected).not.toContain('data-agent-source="agnes"')
    expect(render(agent.id, 'medium')).not.toContain('data-agent-source')
  })

  it('omits a tier when Codex did not report one', () => {
    expect(render(agent.id, undefined)).not.toMatch(/classic_p1<\/span><span/)
  })
})
