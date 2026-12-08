import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionUsage } from '@/features/panel/overview/overviewModel'
import { setCurrentLocale } from '@/i18n/core'
import { renderToStaticMarkup } from 'react-dom/server'
import { LiveTurnUsage, QuickStatusDetail, quickStatusParts } from './QuickStatusDetail'

vi.mock('@/features/settings/SettingsProvider', () => ({ useSettings: () => ({}) }))

const usage: SessionUsage = {
  turns: 1,
  tokens: 400,
  perTurn: [400],
  usage: {
    durationMs: 60_000,
    models: {
      model: {
        input: 20,
        cacheRead: 80,
        cacheWrite: 0,
        output: 300,
        costUsd: null,
        genMs: 3_000,
        genOutput: 300,
      },
    },
  },
}

beforeEach(() => {
  setCurrentLocale('en-US')
})

describe('quick composer status', () => {
  it('reports only observed generation speed and cache readings', () => {
    expect(quickStatusParts(usage)[0]).toBe('100 tok/s')
    expect(quickStatusParts(usage)[1]).toContain('80%')
    expect(quickStatusParts(null)).toEqual([])
  })

  it('shows live reported values without substituting settled values while waiting', () => {
    const live = structuredClone(usage.usage)
    live.codexCache = { main: { input: 100, read: 25 } }
    expect(quickStatusParts(usage, live)).toEqual(['100 tok/s', 'Cache 25.0%'])
    expect(quickStatusParts(usage, null)).toEqual([])
    const collapsed = (current: typeof live | null) =>
      renderToStaticMarkup(<QuickStatusDetail usage={usage} live={current} onClose={() => {}} />)
    expect(collapsed(null).split('</summary>')[0]).toContain('Awaiting usage')
    expect(collapsed(live).split('</summary>')[0]).toContain('400')
    expect(collapsed(live)).not.toMatch(/<details[^>]+\bopen(?:=|\s|>)/)
    const waiting = renderToStaticMarkup(<LiveTurnUsage usage={null} />)
    expect(waiting).toContain('Waiting for Codex usage')
    const measured = renderToStaticMarkup(<LiveTurnUsage usage={live} />)
    expect(measured).toContain('reported so far')
    expect(measured).toContain('400')
    expect(measured).not.toContain('Waiting for Codex usage')
    expect(measured).not.toContain('$')
  })

  it('uses Codex main-thread counts without calling missing cache data zero', () => {
    const sample = structuredClone(usage)
    sample.usage.codexCache = { main: { input: 100, read: null }, agents: { input: 1_000, read: 1_000 } }
    expect(quickStatusParts(sample)).toEqual(['100 tok/s'])
    sample.usage.codexCache.main.read = 0
    expect(quickStatusParts(sample)).toEqual(['100 tok/s', 'Cache 0.0%'])
  })
})
