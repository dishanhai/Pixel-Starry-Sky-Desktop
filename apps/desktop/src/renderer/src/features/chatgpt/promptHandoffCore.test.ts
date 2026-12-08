import type { SessionRecord } from '@pixelsky/protocol'
import { describe, expect, it, vi } from 'vitest'
import { codexHandoffPrompt, codexHandoffTarget, MAX_HANDOFF_LENGTH, queueCodexPrompt } from './promptHandoffCore'

const codex = {
  id: 'chosen', engine: 'codex', model: 'actual-model', effort: 'high',
  platform: null, provider: null,
} as SessionRecord

describe('Chat prompt handoff', () => {
  it('uses only the selected response and removes inline bitmap payloads', () => {
    expect(codexHandoffPrompt('  Inspect the tests.\n![preview](data:image/png;base64,Zm9v)  '))
      .toBe('Inspect the tests.\n![preview]([PNG image])')
  })

  it('only lists active, writable Codex conversations', () => {
    expect(codexHandoffTarget(codex)).toBe(true)
    for (const change of [
      { engine: 'claude' }, { nextEngine: 'claude' }, { archivedAt: 10 },
      { branch: { copyRemoved: true } }, { dot: {} }, { tui: {} },
    ])
      expect(codexHandoffTarget({ ...codex, ...change } as SessionRecord)).toBe(false)
  })

  it('sends a new plain-text message only to the selected conversation with its Codex route', async () => {
    const send = vi.fn(async () => ({ queueId: 'request', status: 'queued' as const }))
    await expect(queueCodexPrompt(codex, '  Reviewed prompt  ', 'request', send))
      .resolves.toEqual({ queueId: 'request', status: 'queued' })
    expect(send).toHaveBeenCalledExactlyOnceWith('chosen', {
      clientMessageId: 'request', text: 'Reviewed prompt', attachments: [],
      settings: { engine: 'codex', model: 'actual-model', effort: 'high', platform: null, provider: null },
    })
  })

  it('does not enqueue a stale, ineligible, blank or oversize request', () => {
    const send = vi.fn()
    expect(queueCodexPrompt(undefined, 'text', 'request', send)).toBeNull()
    expect(queueCodexPrompt({ ...codex, nextEngine: 'claude' }, 'text', 'request', send)).toBeNull()
    expect(queueCodexPrompt(codex, ' ', 'request', send)).toBeNull()
    expect(queueCodexPrompt(codex, 'a'.repeat(MAX_HANDOFF_LENGTH + 1), 'request', send)).toBeNull()
    expect(send).not.toHaveBeenCalled()
  })
})
