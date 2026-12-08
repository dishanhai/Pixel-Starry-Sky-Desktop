import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { DotDeliveryNotice } from './DotDeliveryNotice'
import { I18nProvider } from '@/i18n/I18nProvider'

describe('uncertain Dot delivery', () => {
  it('offers verification and explicit clearing without a resend action', () => {
    const html = renderToStaticMarkup(
      <I18nProvider>
        <DotDeliveryNotice
          text="Submitted task"
          error="Full text not confirmed"
          web="https://chatgpt.com/dots/example"
          busy={false}
          onResolve={() => {}}
        />
      </I18nProvider>,
    )
    expect(html).toContain('Submitted task')
    expect(html).toContain('Full text not confirmed')
    expect(html.indexOf('已核对，解除等待（不重发）')).toBeLessThan(html.indexOf('Full text not confirmed'))
    expect(html).toContain('bg-primary text-primary-fg')
    expect(html).toContain('https://chatgpt.com/dots/example')
    expect(html).toContain('已核对，解除等待（不重发）')
    expect(html).toContain('不会重发消息或撤回云端任务')
    expect(html).not.toContain('disabled=""')
  })
  it('disables clearing while the queue operation is pending', () => {
    expect(
      renderToStaticMarkup(
        <I18nProvider><DotDeliveryNotice text="" web="https://chatgpt.com/dots/example" busy onResolve={() => {}} /></I18nProvider>,
      ),
    ).toContain('disabled=""')
  })
})
