import { useSyncExternalStore } from 'react'
import { EMPTY_PREFS, readPrefs, type ModPrefs } from './modRegistry'

const KEY = 'pixelsky.codex.rail-mods.v1'
const listeners = new Set<() => void>()
let current: ModPrefs | undefined
function fromStorage(): ModPrefs {
  try { const text = localStorage.getItem(KEY); return text ? readPrefs(JSON.parse(text)) : EMPTY_PREFS } catch { return EMPTY_PREFS }
}
function storage(e: StorageEvent) {
  if (e.key !== KEY && e.key !== null) return
  current = fromStorage()
  listeners.forEach(l => l())
}
function subscribe(fn: () => void) {
  if (!listeners.size) { window.addEventListener('storage', storage); current = fromStorage() }
  listeners.add(fn)
  return () => { listeners.delete(fn); if (!listeners.size) window.removeEventListener('storage', storage) }
}
function get() { return current ??= fromStorage() }
export function useMods() { return useSyncExternalStore(subscribe, get, () => EMPTY_PREFS) }
export function updateMods(edit: (p: ModPrefs) => ModPrefs) {
  const next = edit(get())
  if (next === current) return
  current = next
  try { localStorage.setItem(KEY, JSON.stringify(next)) } catch { /* In-memory layout still works. */ }
  listeners.forEach(l => l())
}
