import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nProvider } from '@/i18n/I18nProvider'
import type { ContextWindow } from '@pixelsky/protocol'
import { ContextSection, contextOverviewRows } from './ContextSection'
import type { SectionProps } from './OverviewPanel'
import { overviewPrefs } from './overviewPrefs'

const state = vi.hoisted(() => ({ context: null as ContextWindow | null }))
vi.mock('./overviewData', () => ({ useSessionContext: () => state.context, useHasComposer: () => false }))
vi.mock('@/features/engine', () => ({
  useEngineState: (select: (state: { snapshots: object }) => unknown) => select({ snapshots: {} }),
  bridge: undefined,
}))
vi.mock('@/data', () => ({ isDemo: false }))

const example: ContextWindow = {
  model: 'test',
  used: 490,
  window: 1000,
  input: 400,
  cacheRead: null,
  cacheWrite: null,
  output: null,
  observedAt: null,
  source: 'request',
  stale: false,
  compacting: false,
  diagnosticStale: false,
  diagnostic: {
    model: 'test',
    used: 490,
    window: 1000,
    categories: [
      { kind: 'used', name: 'Messages', tokens: 400 },
      { kind: 'used', name: 'System tools', tokens: 90 },
      { kind: 'buffer', name: 'Autocompact buffer', tokens: 30 },
      { kind: 'deferred', name: 'MCP tools (deferred)', tokens: 96 },
    ],
    tools: [{ name: 'repo.search', tokens: 60 }],
    memory: [{ name: 'memory.md', tokens: 30 }],
    agents: [{ name: 'reviewer', tokens: 21 }],
    skills: [],
    observedAt: Date.now(),
  },
}
const render = () =>
  renderToStaticMarkup(
    <I18nProvider>
      <ContextSection sessionId="s" active mcp={{} as SectionProps['mcp']} />
    </I18nProvider>,
  )

afterEach(() => {
  state.context = null
  overviewPrefs.reset()
})

describe('overview context card', () => {
  it('keeps live occupancy visible while collapsed', () => {
    state.context = example
    overviewPrefs.setAllCollapsed(['context'], true)
    const html = render()
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('49%')
    expect(html).toContain('490 / 1k')
    expect(html).not.toContain('repo.search')
  })

  it('shows all reported groups, keeps deferred tools outside the progress bar', () => {
    state.context = example
    overviewPrefs.setAllCollapsed([], false)
    expect(contextOverviewRows(example).map(({ kind, tokens }) => [kind, tokens])).toEqual([
      ['used', 400],
      ['used', 90],
      ['buffer', 30],
      ['free', 480],
      ['deferred', 96],
    ])
    const html = render()
    expect(html).toContain('aria-valuenow="49"')
    expect(html).toContain('repo.search')
    expect(html).toContain('memory.md')
    expect(html).toContain('reviewer')
    expect(html).not.toContain('width:9.6%')
  })

  it('shows a total without invented categories when only request telemetry is available', () => {
    state.context = { ...example, diagnostic: null }
    overviewPrefs.setAllCollapsed([], false)
    expect(contextOverviewRows(state.context)).toEqual([])
    const html = render()
    expect(html).toContain('49%')
    expect(html).not.toContain('repo.search')
  })
})
