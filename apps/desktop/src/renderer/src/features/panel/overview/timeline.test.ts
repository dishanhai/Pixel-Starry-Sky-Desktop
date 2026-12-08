import { expect, it } from 'vitest'
import type { Item } from '@pixelsky/protocol'
import { timelineEntries } from './timeline'

const change = (id: string, path: string, subagentCall?: string, status: 'completed' | 'failed' = 'completed'): Item => ({
  id, status, kind: 'file_change', subagentCall,
  changes: [{ path, kind: 'update', diff: '@@ -1 +1 @@', added: 1, removed: 1 }],
})

it('collapses repeated writes without hiding older meaningful events', () => {
  const rows = timelineEntries([
    change('a', 'src/a.ts'),
    change('b', 'src/b.ts'),
    change('c', 'src/a.ts'),
    { kind: 'command', id: 'build', command: 'gradle test', status: 'failed', exitCode: 1, output: '', description: null },
  ])
  expect(rows.map(row => row.item.id)).toEqual(['a', 'build'])
  const row = rows[0]!
  expect('files' in row && [...row.files.values()].map(f => [f.file.path, f.itemId])).toEqual([
    ['src/a.ts', 'a'], ['src/b.ts', 'b'],
  ])
})

it('keeps different agents, failed writes and different turns separate', () => {
  const rows = timelineEntries([
    change('a', 'a', 'agent-1'),
    change('b', 'a', 'agent-2'),
    change('c', 'a', 'agent-2', 'failed'),
    { kind: 'user', id: 'request', text: 'continue', createdAt: 0 },
    change('d', 'a', 'agent-1'),
  ])
  expect(rows.map(row => row.item.id)).toEqual(['a', 'b', 'c', 'request', 'd'])
})
