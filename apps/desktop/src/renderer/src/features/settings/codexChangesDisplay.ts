import { useSyncExternalStore } from 'react'
import { onStoredChange } from './storedValue'

export type CodexChangesDisplay = 'pill' | 'bar'
export const CODEX_CHANGES_DISPLAY_KEY = 'pixelsky.codex-changes-display'
export const parseCodexChangesDisplay = (value: unknown): CodexChangesDisplay => (value === 'bar' ? 'bar' : 'pill')

function read(fallback: CodexChangesDisplay = 'pill'): CodexChangesDisplay {
  try {
    return parseCodexChangesDisplay(localStorage.getItem(CODEX_CHANGES_DISPLAY_KEY))
  } catch {
    return fallback
  }
}

let display = read()
const listeners = new Set<() => void>()
let stopWatching: (() => void) | undefined

function update(next: CodexChangesDisplay) {
  if (display === next) return
  display = next
  listeners.forEach(listener => listener())
}

function subscribe(listener: () => void) {
  if (!listeners.size) {
    stopWatching = onStoredChange(CODEX_CHANGES_DISPLAY_KEY, () => update(read(display)))
  }
  listeners.add(listener)
  // Another window may have changed the saved preference before any view mounted.
  if (listeners.size === 1) update(read(display))
  return () => {
    listeners.delete(listener)
    if (!listeners.size) stopWatching?.()
  }
}

export function setCodexChangesDisplay(next: CodexChangesDisplay) {
  try {
    localStorage.setItem(CODEX_CHANGES_DISPLAY_KEY, next)
  } catch {
    /* The selected mode remains usable for this run. */
  }
  update(next)
}

export function useCodexChangesDisplay(): CodexChangesDisplay {
  return useSyncExternalStore(
    subscribe,
    () => display,
    () => 'pill',
  )
}
