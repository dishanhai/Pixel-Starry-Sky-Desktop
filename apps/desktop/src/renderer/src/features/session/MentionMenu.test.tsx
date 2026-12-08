import { renderToStaticMarkup } from 'react-dom/server'
import { AtSign, Paperclip } from 'lucide-react'
import { expect, it, vi } from 'vitest'
import { MentionMenu } from './MentionMenu'

vi.mock('@/features/editor/target', () => ({ keyRef: vi.fn(), refKey: vi.fn() }))

it('renders grouped tools, files and skills with a shared accessible index and SVG icons', () => {
  const html = renderToStaticMarkup(<MentionMenu id="mentions" loading={false} selected={1} onChoose={vi.fn()}
    entries={[
      { kind: 'tools', tool: { id: 'attach', label: 'Attach file', icon: Paperclip, run: vi.fn() } },
      { kind: 'file', file: { kind: 'file', path: 'src/main.ts', name: 'main.ts' } },
      { kind: 'skills', tool: { id: 'review', label: 'Review', detail: 'Review a patch', icon: AtSign, run: vi.fn() } },
    ]} />)
  expect(html.match(/<svg /g)).toHaveLength(3)
  expect(html.indexOf('Attach file')).toBeLessThan(html.indexOf('main.ts'))
  expect(html).toContain('data-mention-index="1" aria-selected="true"')
  expect(html).toContain('Review a patch')
})
