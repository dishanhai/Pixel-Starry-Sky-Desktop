import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '@/i18n/I18nProvider'
import { tr } from '../../../i18n/core'
import { CodexTodoBar } from './CodexTodoBar'

vi.hoisted(() => {
  ;(globalThis as { window?: unknown }).window ??= {
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }
})

describe('CodexTodoBar', () => {
  it('is visible even when the model did not make a plan', () => {
    const html = renderToStaticMarkup(
      <I18nProvider>
        <CodexTodoBar plan={null} />
      </I18nProvider>,
    )
    expect(html).toContain('data-codex-todo-bar')
    expect(html).toContain(tr('session.todo.noCurrent'))
    expect(html).not.toContain('<details')
  })

  it('shows the active turn and independently completed children', () => {
    const html = renderToStaticMarkup(
      <I18nProvider>
        <CodexTodoBar
          plan={{
            id: 'cx-plan-current',
            done: 1,
            steps: [
              { text: 'Parent', status: 'in_progress', taskKey: '1' },
              { text: 'Child one', status: 'completed', taskKey: '1.1' },
              { text: 'Child two', status: 'pending', taskKey: '1.2' },
            ],
          }}
        />
      </I18nProvider>,
    )
    expect(html).toContain('<details')
    expect(html).toContain('1/3')
    expect(html.match(/data-todo-child="true"/g)).toHaveLength(2)
    expect(html).toContain('data-step-status="pending"')
  })
})
