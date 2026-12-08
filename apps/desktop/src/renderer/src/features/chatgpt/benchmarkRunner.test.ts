import { expect, it } from 'vitest'
import { runBenchmarkJobs } from './benchmarkRunner'

it('runs independent questions concurrently up to the selected limit', async () => {
  let active = 0, peak = 0
  const seen: number[] = []
  await runBenchmarkJobs([0, 1, 2, 3, 4], 2, () => true, async value => {
    peak = Math.max(peak, ++active)
    await Promise.resolve()
    seen.push(value)
    active--
  })
  expect(peak).toBe(2)
  expect(seen.sort()).toEqual([0, 1, 2, 3, 4])
})

it('waits for in-flight requests and starts no new ones after a failure or stop', async () => {
  const seen: number[] = []
  let stop = false
  await runBenchmarkJobs([0, 1, 2, 3], 2, () => !stop, async value => {
    await Promise.resolve()
    seen.push(value)
    stop = true
  })
  expect(seen).toEqual([0, 1])
})
