import { useSyncExternalStore } from 'react'
import type { LocalWorkspaceSample } from '../../../../shared/types/memory'

let latest: LocalWorkspaceSample | null = null
const listeners = new Set<() => void>()
const value = () => latest
function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function publishWorkspaceSample(sample: LocalWorkspaceSample) {
  if (latest && sample.at <= latest.at) return
  latest = sample
  listeners.forEach(listener => listener())
}

export function useWorkspaceSample() {
  return useSyncExternalStore(subscribe, value, value)
}
