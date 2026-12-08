import { describe, expect, it, vi } from 'vitest'
import { Search } from 'lucide-react'
import { filterAddTools, skillInsertion, type AddToolGroup } from './ComposerAddMenu'

const row = (id: string, label: string, detail?: string) => ({ id, label, detail, icon: Search, run: vi.fn() })

describe('expanded composer tools', () => {
  const groups: AddToolGroup[] = [
    { id: 'add', label: 'Add', tools: [row('folder', 'Folder'), row('plan', 'Plan mode', 'Read-only planning')] },
    { id: 'plugins', label: 'Plugins and skills', tools: [row('preview', 'Preview', 'Render SVG')] },
    { id: 'empty', label: 'No configured agents', tools: [] },
  ]

  it('preserves group and tool order, omitting empty groups', () => {
    expect(filterAddTools(groups, '').map(g => [g.id, g.tools.map(t => t.id)]))
      .toEqual([['add', ['folder', 'plan']], ['plugins', ['preview']]])
  })

  it('finds entries by group and description without executing their actions', () => {
    expect(filterAddTools(groups, '  PLUGINS svg ')[0]?.tools.map(t => t.id)).toEqual(['preview'])
    expect(filterAddTools(groups, 'missing')).toEqual([])
    for (const group of groups) for (const tool of group.tools) expect(tool.run).not.toHaveBeenCalled()
  })

  it('inserts a registered skill at the cursor without joining words or accepting a multiline name', () => {
    expect(skillInsertion('plugin:preview', 'Inspect')).toBe(' $plugin:preview ')
    expect(skillInsertion('preview', 'Inspect ')).toBe('$preview ')
    expect(skillInsertion('preview', '')).toBe('$preview ')
    expect(skillInsertion('bad\nname', '')).toBeNull()
  })
})
