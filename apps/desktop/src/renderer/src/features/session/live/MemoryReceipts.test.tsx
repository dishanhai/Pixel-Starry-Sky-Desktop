import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import type { Item } from '@pixelsky/protocol'
import { I18nProvider } from '@/i18n/I18nProvider'
import { MemoryCalls, MemoryCitations, trackedMemoryCalls } from './MemoryReceipts'

it('only tracks calls carrying typed engine evidence, not prose or a similar tool name', () => {
  const plain: Item = { kind: 'assistant', id: 'a', text: 'I remember a title', status: 'completed' }
  const tool: Item = { kind: 'tool', id: 't', tool: 'mcp', name: 'unknown / memory_search', title: '', output: '', status: 'completed' }
  const actual: Item = { ...tool, id: 'm', name: 'magpie-memory / memory_search', memoryAction: 'read' }
  expect(trackedMemoryCalls([plain, tool, actual])).toEqual([actual])
  const html = renderToStaticMarkup(<I18nProvider><MemoryCalls items={[plain, tool, actual]} /></I18nProvider>)
  expect(html.match(/aria-haspopup="dialog"/g)).toHaveLength(1)
  expect(html).not.toContain('unknown / memory_search')
})

it('only renders a reference badge when the engine provides citations', () => {
  const render = (entries: Parameters<typeof MemoryCitations>[0]['entries']) => renderToStaticMarkup(
    <I18nProvider><MemoryCitations entries={entries} /></I18nProvider>,
  )
  expect(render(undefined)).toBe('')
  const html = render([{ path: 'C:/private/example.md', lineStart: 2, lineEnd: 3, note: 'A local reference' }])
  expect(html).toContain('aria-expanded="false"')
  expect(html).not.toContain('C:/private/')
})
