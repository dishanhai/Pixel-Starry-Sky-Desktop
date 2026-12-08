import { afterEach, expect, it, vi } from 'vitest'
import {
  CODEX_CHANGES_DISPLAY_KEY,
  parseCodexChangesDisplay,
  setCodexChangesDisplay,
  useCodexChangesDisplay,
} from './codexChangesDisplay'

const subscriber = vi.hoisted(() => ({ stop: undefined as (() => void) | undefined }))
vi.mock('react', () => ({
  useSyncExternalStore: (subscribe: (fn: () => void) => () => void, snapshot: () => unknown) => {
    subscriber.stop ??= subscribe(() => {})
    return snapshot()
  },
}))

afterEach(() => {
  subscriber.stop?.()
  subscriber.stop = undefined
  vi.unstubAllGlobals()
})

it('loads saved mode, applies local changes and consumes cross-window changes', () => {
  const window = new EventTarget()
  const values = new Map([[CODEX_CHANGES_DISPLAY_KEY, 'bar']])
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  }
  vi.stubGlobal('window', window)
  vi.stubGlobal('localStorage', storage)
  expect(useCodexChangesDisplay()).toBe('bar')
  setCodexChangesDisplay('pill')
  expect(useCodexChangesDisplay()).toBe('pill')
  expect(storage.getItem(CODEX_CHANGES_DISPLAY_KEY)).toBe('pill')
  values.set(CODEX_CHANGES_DISPLAY_KEY, 'bar')
  window.dispatchEvent(Object.assign(new Event('storage'), { storageArea: storage, key: CODEX_CHANGES_DISPLAY_KEY }))
  expect(useCodexChangesDisplay()).toBe('bar')
})

it('defaults missing or unrecognized values to the native pill', () => {
  expect(parseCodexChangesDisplay(null)).toBe('pill')
  expect(parseCodexChangesDisplay('future')).toBe('pill')
})
