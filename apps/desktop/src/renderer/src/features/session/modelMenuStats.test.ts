import { describe, expect, it, vi } from 'vitest'
import type { UsageGroupRow } from '@pixelsky/protocol'
import { modelMenuStats } from './modelMenuStats'

vi.mock('@/features/engine', () => ({ bridge: null }))
vi.mock('@/features/usage/source', () => ({ onUsageChange: vi.fn() }))

describe('model menu personal measurements', () => {
  const row = (key: string, input: number, cacheRead: number, cacheWrite: number, output = 0) =>
    ({ key, input, cacheRead, cacheWrite, output, costKnown: 0, records: 1 }) as UsageGroupRow
  const entries = new Map([
    ['gpt-6.2-sol', row('gpt-6.2-sol', 40, 50, 10, 1_000_000)],
    ['gpt-6.2-astra', row('gpt-6.2-astra', 800, 0, 0)],
    ['random/gpt-6.2-sol', row('random/gpt-6.2-sol', 100, 0, 0)],
  ])
  it('reads only the same model and distinguishes no use from no cache hits', () => {
    expect(modelMenuStats('gpt-6.2-sol', entries, 272_000)).toMatchObject({
      context: 272_000,
      configured: true,
      cache: 0.5,
    })
    expect(modelMenuStats('gpt-6.2-sol', entries).apiUsd).toBeCloseTo(10)
    expect(modelMenuStats('gpt-6.2-astra', entries).cache).toBe(0)
    expect(modelMenuStats('gpt-6-sol', entries).cache).toBeNull()
    expect(modelMenuStats('random/gpt-6.2-sol', entries)).toMatchObject({ apiUsd: null, context: null })
    expect(modelMenuStats('byoc-model', entries, undefined, 32000).context).toBe(32000)
  })
})
