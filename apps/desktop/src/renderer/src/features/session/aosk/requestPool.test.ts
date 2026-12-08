import { it, expect, vi } from 'vitest'
import { AssessmentPool } from './requestPool'
import type { AoskModelResult } from '../../../../../shared/types/ai'
it('coalesces identical in-flight assessments, preserves individual cancellation, then releases the key', async () => {
  const pool = new AssessmentPool()
  let complete!: (r: AoskModelResult) => void
  const launch = vi.fn(
    (_signal: AbortSignal) =>
      new Promise<AoskModelResult>(resolve => {
        complete = resolve
      }),
  )
  const first = new AbortController()
  const second = new AbortController()
  const a = pool.run('same', first.signal, launch),
    b = pool.run('same', second.signal, launch)
  await Promise.resolve()
  first.abort()
  expect(await a).toMatchObject({ problem: 'cancelled' })
  expect(launch.mock.calls[0][0].aborted).toBe(false)
  complete({ ok: false, problem: 'network', detail: 'fixture' })
  expect(await b).toMatchObject({ problem: 'network' })
  expect(launch).toHaveBeenCalledTimes(1)
  const third = pool.run('same', second.signal, launch)
  await Promise.resolve()
  second.abort()
  expect(await third).toMatchObject({ problem: 'cancelled' })
  expect(launch.mock.calls[1][0].aborted).toBe(true)
})
