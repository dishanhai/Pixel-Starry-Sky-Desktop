import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { I18nProvider } from '@/i18n/I18nProvider'
import { NativeChatMarkdown } from '@/features/chatgpt/NativeChatMarkdown'
import { pngImage, stripReplyBitmaps } from '../../../../shared/types/response-images'
import { Markdown } from './Markdown'

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aJfoAAAAASUVORK5CYII='
const svg = '<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>'
describe('model reply image rendering', () => {
  it.each([Markdown, NativeChatMarkdown])('renders SVG and PNG with the conversation renderer', Renderer => {
    const input = [
      svg,
      '![pixel](data:image/png;base64,' + png + ')',
      '~~~svg\n' + svg + '\n~~~',
      '~~~png\n' + png + '\n~~~',
      '![embedded](data:image/svg+xml,' + encodeURIComponent(svg) + ')',
    ].join('\n\n')
    const html = renderToStaticMarkup(
      <I18nProvider>
        <Renderer text={input} />
      </I18nProvider>,
    )
    expect(html.match(/<img\b/g)).toHaveLength(5)
    expect(html).toContain('alt="pixel"')
    expect(html).toContain('data:image/svg+xml,')
    expect(html).not.toContain('<rect width="10"')
  })
  it('does not interpret generic HTML or untrusted URLs as embedded image content', () => {
    const badSvg = '<svg><foreignObject>unsafe</foreignObject></svg>'
    const html = renderToStaticMarkup(
      <I18nProvider>
        <NativeChatMarkdown
          text={[
            badSvg,
            '![svg](data:image/svg+xml,' + encodeURIComponent(badSvg) + ')',
            '![fake](data:image/png;base64,aGVsbG8=)',
            '![remote](https://example.com/x.png)',
          ].join('\n\n')}
        />
      </I18nProvider>,
    )
    expect(html).not.toMatch(/<img|<foreignObject|src=/)
    expect(html).toContain('data-response-image="unavailable"')
  })
  it('verifies the PNG header and strips bitmaps from subsequent chat requests', () => {
    expect(pngImage(png)).toBe('data:image/png;base64,' + png)
    expect(pngImage('aGVsbG8=')).toBeNull()
    expect(stripReplyBitmaps('![图](data:image/png;base64,' + png + ')')).not.toContain(png)
    expect(stripReplyBitmaps('~~~png\n' + png + '\n~~~')).toBe('[PNG image]')
  })
})
