import { describe, expect, it } from 'vitest'
import {
  activatePanelTab,
  emptyPanel,
  parsePanel,
  panelCloseTargets,
  removePanelTabs,
  restorePanels,
} from './workspaceState'
import { fileTab } from '../panes/tree'

describe('right workspace resource layout', () => {
  const file = fileTab({ projectId: 'project-a' }, 'src/main.ts')
  it('restores valid resources and recovers from a removed active tab', () => {
    expect(parsePanel({ tabs: ['files', null, 'unknown-tool', file, file], active: 'unknown-tool' })).toEqual({
      tabs: ['files', file],
      active: 'files',
    })
    expect(parsePanel({ tabs: [], active: null })).toEqual({ tabs: [], active: null })
  })
  it('reopening the same file activates its existing tab', () => {
    const layout = { tabs: [file, 'terminal', 'browser'], active: 'browser' }
    expect(activatePanelTab(layout, file)).toEqual({ ...layout, active: file })
  })
  it('batch close targets are calculated before confirmation and preserve the selected tab', () => {
    const layout = { tabs: ['files', file, 'terminal', 'browser'], active: file }
    const targets = panelCloseTargets(layout, file, 'right')
    expect(targets).toEqual(['terminal', 'browser'])
    expect(removePanelTabs(layout, targets)).toEqual({ tabs: ['files', file], active: file })
    expect(removePanelTabs(layout, [file])).toEqual({ tabs: ['files', 'terminal', 'browser'], active: 'terminal' })
    expect(panelCloseTargets(layout, 'missing', 'all')).toEqual([])
  })
})

describe('conversation info layout migration', () => {
  it('removes the old overview tab, preserving other resources and active tabs', () => {
    const old = JSON.stringify({
      a: { tabs: ['overview', 'files', 'git'], active: 'overview' },
      b: { tabs: [fileTab({ projectId: 'project' }, 'main.ts'), 'overview', 'terminal'], active: 'terminal' },
      c: { tabs: ['overview'], active: 'overview' },
      d: { tabs: [], active: null },
    })
    const panels = restorePanels(old, null)
    expect(panels.a).toEqual({ tabs: ['files', 'git'], active: 'files' })
    expect(panels.b.tabs).toHaveLength(2)
    expect(panels.b.active).toBe('terminal')
    expect(panels.c).toEqual(emptyPanel)
    expect(panels.d).toEqual({ tabs: [], active: null })
    expect(restorePanels(null, old)).toEqual(panels)
  })
  it('ignores malformed layout shape and keeps v2 authoritative', () => {
    expect(restorePanels(null, null)).toEqual({})
    expect(restorePanels('[]', null)).toEqual({})
    expect(restorePanels('{}', '{"a":{"tabs":["files"]}}')).toEqual({})
    expect(() => restorePanels('{', null)).toThrow()
  })
})
