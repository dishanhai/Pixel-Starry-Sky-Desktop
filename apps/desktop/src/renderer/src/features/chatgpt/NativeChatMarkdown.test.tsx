import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '@/i18n/I18nProvider'
import { NativeChatMarkdown } from './NativeChatMarkdown'

vi.mock('@/ui/CopyButton', () => ({
  CopyButton: ({ text }: { text: string }) => <button data-copy={text} />,
}))

describe('native chat message formatting', () => {
  it('renders Chinese headings, line breaks, quotes, lists, code and GFM tables', () => {
    const html = renderToStaticMarkup(
      <I18nProvider>
        <NativeChatMarkdown
          text={[
            '## 更新内容',
            '',
            '第一行',
            '第二行 **重点**',
            '',
            '> 说明',
            '',
            '- 清单',
            '',
            '| 项目 | 状态 |',
            '| --- | --- |',
            '| 表格 | 已完成 |',
            '',
            '```js',
            'const value = 42',
            '```',
          ].join('\n')}
        />
      </I18nProvider>,
    )
    for (const fragment of [
      '<span>更新内容</span>',
      '<br/>',
      '<strong>重点</strong>',
      '<blockquote>',
      '<li>清单</li>',
      'overflow-x-auto',
      '<th>项目</th>',
      '<td>已完成</td>',
      '<code class="language-js">const value = 42',
    ])
      expect(html).toContain(fragment)
  })

  it('does not render raw HTML, load images, or activate message links', () => {
    const html = renderToStaticMarkup(
      <I18nProvider>
        <NativeChatMarkdown
          text={[
            '<iframe src="https://example.com" />',
            '',
            '![remote](https://example.com/image.png)',
            '[visible label](https://example.com)',
          ].join('\n')}
        />
      </I18nProvider>,
    )
    expect(html).toContain('visible label')
    expect(html).not.toMatch(/<iframe|<img|href=|src=/)
  })

  it('copies a heading through its subsections, but not the next peer; snippets preserve their source', () => {
    const html = renderToStaticMarkup(
      <I18nProvider>
        <NativeChatMarkdown
          text={[
            '## First',
            '',
            'intro',
            '',
            '### Child',
            '',
            'child content',
            '',
            '| A | B |',
            '| - | - |',
            '| x | y |',
            '',
            '~~~sh',
            '# this is a shell comment',
            '  echo ok',
            '~~~',
            '',
            '## Second',
            '',
            'later',
          ].join('\n')}
        />
      </I18nProvider>,
    )
    const copies = [...html.matchAll(/data-copy="([^"]*)"/g)].map(match => match[1])
    expect(copies).toEqual([
      '## First\n\nintro\n\n### Child\n\nchild content\n\n| A | B |\n| - | - |\n| x | y |\n\n~~~sh\n# this is a shell comment\n  echo ok\n~~~',
      '### Child\n\nchild content\n\n| A | B |\n| - | - |\n| x | y |\n\n~~~sh\n# this is a shell comment\n  echo ok\n~~~',
      '| A | B |\n| - | - |\n| x | y |',
      '# this is a shell comment\n  echo ok',
      '## Second\n\nlater',
    ])
  })
})
