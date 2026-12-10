import { dotError } from './errors'
import { useEffect, useSyncExternalStore } from 'react'
import type { DotCatalogState } from '../../../../shared/types/dot-chat'
import { dotRoomKey, dotViewCache } from './viewCache'
import { dotImageCache } from './imageCache'

/**
 * Eligibility comes from the main process. Only a definitive result allows automatic tab pruning.
 */
let state: DotCatalogState & { loading: boolean; checked: boolean } = {
  eligible: false,
  entries: [],
  errors: [],
  unread: [],
  loading: false,
  checked: false,
}
const listeners = new Set<() => void>()
let pending: Promise<void> | null = null
let started = false
let accountKey = ''
const retryDelays = [2_000, 8_000, 30_000, 60_000] as const
let retryStep = 0
let retryTimer: number | undefined
const publish = (): void => listeners.forEach(fn => fn())

function canRetry(): boolean {
  return navigator.onLine !== false && document.visibilityState !== 'hidden'
}

function cancelRetry(): void {
  if (retryTimer !== undefined) window.clearTimeout(retryTimer)
  retryTimer = undefined
}

function scheduleRetry(): void {
  if (!state.retryable) retryStep = 0
  if (!state.retryable || !canRetry() || retryTimer !== undefined) return
  const delay = retryDelays[Math.min(retryStep++, retryDelays.length - 1)]
  retryTimer = window.setTimeout(() => {
    retryTimer = undefined
    if (canRetry()) void refreshDots()
  }, delay)
}

export function refreshDots(): Promise<void> {
  if (pending) return pending
  const api = window.pixelsky?.dotChat
  if (!api) return Promise.resolve()
  cancelRetry()
  state = { ...state, loading: true }
  publish()
  pending = api
    .catalog(true)
    .then(
      next => {
        const authorizedRooms = new Set(next.entries.map(dotRoomKey))
        if (!next.retryable) {
          dotViewCache.retain(authorizedRooms)
          dotImageCache.retain(authorizedRooms)
        }
        state = { ...next, loading: false, checked: !next.retryable }
      },
      error => {
        state = {
          ...state,
          entries: state.entries.map(entry => ({ ...entry, status: 'unavailable' })),
          loading: false,
          checked: false,
          retryable: true,
          errors: [dotError(error)],
        }
      },
    )
    .finally(() => {
      pending = null
      publish()
      scheduleRetry()
    })
  return pending
}

export function startDotDiscovery(): void {
  if (started || !window.pixelsky?.dotChat) return
  started = true
  window.pixelsky?.engine.onEvent(event => {
    if (event.kind !== 'engine_accounts' || event.accounts.engine !== 'codex') return
    const key = JSON.stringify(event.accounts.accounts.map(a => [a.id, a.email, a.plan, a.status]))
    if (accountKey === key) return
    accountKey = key
    // A read can trigger its own account event. Only refresh when account data changes.
    window.setTimeout(() => void refreshDots(), 500)
  })
  window.pixelsky?.dotChat?.onChange?.(change => {
    state = { ...state, unread: change.unread }
    publish()
  })
  window.addEventListener('offline', cancelRetry)
  window.addEventListener('online', () => {
    retryStep = 0
    void refreshDots()
  })
  document.addEventListener('visibilitychange', () => {
    if (!canRetry()) cancelRetry()
    else if (state.retryable && !pending) void refreshDots()
  })
  void refreshDots()
}

export function useDots() {
  useEffect(startDotDiscovery, [])
  return useSyncExternalStore(
    fn => {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
    () => state,
    () => state,
  )
}
