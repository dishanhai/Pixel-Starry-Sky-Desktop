import { afterEach, expect, it, vi } from 'vitest'
import { AoskWatchdog } from './watchdog'

afterEach(() => vi.useRealTimers())
const start = (guard: AoskWatchdog) =>
  guard.event('s', { type: 'item_completed', item: { kind: 'user', id: 'c', turnId: 't', text: 'test', createdAt: 0 } })
it('interrupts the correlated turn only once at its timeout and cancels timers on completion', () => {
  vi.useFakeTimers()
  const stop = vi.fn()
  const guard = new AoskWatchdog(stop)
  guard.arm('s', 'c', null, 1)
  start(guard)
  vi.advanceTimersByTime(60000)
  expect(stop.mock.calls).toEqual([['s', 't', 'timeout']])
  guard.arm('s', 'c', null, 1)
  start(guard)
  guard.event('s', { type: 'turn_completed', outcome: 'completed', error: null, turnId: 't' })
  vi.advanceTimersByTime(60000)
  expect(stop).toHaveBeenCalledTimes(1)
})
it('deduplicates repeated usage reports and ignores usage for other turns', () => {
  const stop = vi.fn()
  const guard = new AoskWatchdog(stop)
  guard.arm('s', 'c', 100, null)
  start(guard)
  const message = (turnId: string, messageId: string, input: number) =>
    guard.event('s', {
      type: 'request_usage',
      request: {
        turnId,
        messageId,
        input,
        cacheRead: 0,
        cacheWrite: 0,
        observedAt: 1,
        model: 'test',
      },
    })
  message('other', 'one', 500)
  message('t', 'one', 50)
  message('t', 'one', 50)
  expect(stop).not.toHaveBeenCalled()
  message('t', 'two', 51)
  message('t', 'three', 50)
  expect(stop.mock.calls).toEqual([['s', 't', 'budget']])
})
