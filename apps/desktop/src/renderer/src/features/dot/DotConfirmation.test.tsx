import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { I18nProvider } from '@/i18n/I18nProvider'
import { DotConfirmation } from './DotConfirmation'
import { dotConfirmationUrl } from './conversation'

describe('Dot confirmation card', () => {
  it('surfaces a visible approval link without any local grant or deny controls', () => {
    const html = renderToStaticMarkup(
      <I18nProvider><DotConfirmation dotId="dot-1" rowId="dot-Sentinel_2" /></I18nProvider>,
    )
    expect(html).toContain('Dot 发来确认请求')
    expect(html).toContain('查看审批选项')
    expect(html).toContain('https://chatgpt.com/dots?id=dot-1&amp;message_id=Sentinel_2')
    expect(html).not.toContain('<button')
  })

  it('treats IDs as query values and stays on the official site', () => {
    const url = new URL(dotConfirmationUrl('1&message_id=other', 'dot-Sentinel_2#extra'))
    expect(url.origin).toBe('https://chatgpt.com')
    expect([...url.searchParams.entries()]).toEqual([
      ['id', '1&message_id=other'],
      ['message_id', 'Sentinel_2#extra'],
    ])
  })
})
