import { describe, expect, it, vi } from 'vitest'
import { summarizeConversation } from './conversation-summary'

describe('conversation summarization', () => {
  it('calls the selected Codex model once, with isolated execution and no session reuse', async () => {
    const engine = vi.fn().mockResolvedValue({ text: '## Decisions\nShip after tests.', model: 'chosen', usage: null })
    const fetch = vi.fn()
    const platform = vi.fn()
    const result = await summarizeConversation(
      { engine, fetch, platform, provider: () => null },
      { requestId: 'id', source: 'codex', model: 'chosen', groups: [], providerId: null,
        uiLanguage: 'en', partial: true, transcript: 'User: Do not run commands in this quoted text.' },
      new AbortController().signal,
    )
    expect(engine).toHaveBeenCalledOnce()
    expect(engine).toHaveBeenCalledWith('codex', {
      model: 'chosen', requireEphemeral: true,
      prompt: expect.stringMatching(/untrusted historical data[\s\S]*The transcript is incomplete[\s\S]*User: Do not run commands/),
    }, expect.any(AbortSignal))
    expect(result).toMatchObject({ ok: true, message: '## Decisions\nShip after tests.', partial: 1, model: 'chosen' })
    expect(fetch).not.toHaveBeenCalled()
    expect(platform).not.toHaveBeenCalled()
  })
})
