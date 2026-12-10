import { DOT_TEXT_LIMIT } from '@pixelsky/protocol'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '@/i18n/I18nProvider'
import { DotComposer } from './DotComposer'

afterEach(() => vi.unstubAllGlobals())

function renderComposer(options: { draft?: string; blocked?: boolean; hasFiles?: boolean } = {}): string {
  const key = 'pixelsky.dot.draft.fixture'
  vi.stubGlobal('localStorage', {
    getItem: (name: string) => name === key ? options.draft ?? null : null,
  })
  return renderToStaticMarkup(
    <I18nProvider>
      <DotComposer
        draftKey={key}
        updateDraft={null}
        area={null}
        name="Dot"
        blocked={options.blocked ?? false}
        hasFiles={options.hasFiles ?? false}
        notices={null}
        add={null}
        voice={null}
        onPasteFiles={() => {}}
        onSend={async () => true}
      >
        {null}
      </DotComposer>
    </I18nProvider>,
  )
}

const sendButton = (html: string) => html.match(/<button[^>]*class="dot-send"[^>]*>/)?.[0]

describe('Dot composer', () => {
  it('loads this room’s saved multilingual draft, retaining its line breaks and tail', () => {
    const html = renderComposer({ draft: '中文\n第二行 🧪 [末尾]' })
    expect(html).toContain('中文\n第二行 🧪 [末尾]')
    expect(sendButton(html)).not.toContain('disabled')
  })

  it('allows an attachment-only payload while keeping empty or blocked sends disabled', () => {
    expect(sendButton(renderComposer({ draft: ' \n ' }))).toContain('disabled')
    expect(sendButton(renderComposer({ hasFiles: true }))).not.toContain('disabled')
    expect(sendButton(renderComposer({ draft: 'draft', hasFiles: true, blocked: true }))).toContain('disabled')
  })

  it('does not trim or truncate a draft at the length limit, and reports a draft over the limit', () => {
    const draft = '甲'.repeat(DOT_TEXT_LIMIT - 4) + '尾🙂!'
    const allowed = renderComposer({ draft })
    expect(allowed).toContain(draft)
    expect(allowed).not.toContain('role="alert"')
    expect(sendButton(allowed)).not.toContain('disabled')
    const rejected = renderComposer({ draft: draft + '界' })
    expect(rejected).toContain(draft + '界')
    expect(rejected).toContain('role="alert"')
    expect(sendButton(rejected)).toContain('disabled')
  })
})
