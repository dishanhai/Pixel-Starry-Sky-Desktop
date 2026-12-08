import { expect, it, vi } from 'vitest'
import { emptyRecord } from './record'
import { watchMonitorRevisions } from './useMonitorController'

vi.mock('../AoskRoutes', () => ({ useAoskRoutes: vi.fn() }))
vi.mock('./ExecutionRoute', () => ({ useExecutionRoute: vi.fn() }))
vi.mock('./Projection', () => ({ clearProjection: vi.fn(), publishProjection: vi.fn() }))
vi.mock('@/features/engine/store', () => ({}))
vi.mock('@/features/machines/store', () => ({}))

it('refreshes the mounted session after local saves settle, coalesces revisions, and releases the old window', async () => {
  const current = { data: emptyRecord(), revision: 1, pending: Promise.resolve(), live: true, loaded: true }
  let persisted = 1
  const reload = vi.fn(async () => { current.revision = persisted })
  const off = vi.fn()
  let changed!: (id: string, revision: number) => void
  const stop = watchMonitorRevisions('viewed', { ref: { current }, reload, setError: vi.fn() }, fn => { changed = fn; return off })
  const settle = () => new Promise<void>(resolve => setTimeout(resolve, 0))
  await settle()
  expect(reload).toHaveBeenCalledTimes(1)
  let finish!: () => void
  current.pending = new Promise<void>(resolve => { finish = resolve })
  changed('other', 8)
  changed('viewed', 2)
  await settle()
  current.revision = persisted = 2
  finish()
  await settle()
  expect(reload).toHaveBeenCalledTimes(1)
  persisted = 4
  changed('viewed', 3)
  changed('viewed', 4)
  await settle()
  expect(reload).toHaveBeenCalledTimes(2)
  changed('viewed', 5)
  stop()
  await settle()
  expect(off).toHaveBeenCalledOnce()
  expect(reload).toHaveBeenCalledTimes(2)
})
