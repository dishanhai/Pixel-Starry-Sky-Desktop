import type { FileChange } from '@pixelsky/protocol'

export interface WriteTarget {
  reported: string
  actual?: string
  key?: string
  display: string
  scope: 'workspace' | 'external' | 'unbound' | 'unresolved'
  permission: 'workspace' | 'granted' | 'outside' | 'unknown'
  sensitive: boolean
}

export interface WriteObservation extends WriteTarget {
  operation: FileChange['kind']
}

export type WriteObservations = Record<string, WriteObservation[]>

/** Directories selected by the user for AOSK. This does not modify engine sandbox settings. */
export interface AoskScopeBinding {
  workspace?: string
  extraDirs: string[]
}

export function isProtectedWrite(path: string): boolean {
  const parts = path.toLowerCase().split(/[\\/]+/)
  const base = (parts.at(-1) ?? '').split(':')[0]!
  return parts.some(part => ['.git', '.ssh', '.gnupg'].includes(part))
    || (/^\.env(?:\.|$)/.test(base) && !/\.(?:example|sample|template|dist)$/.test(base))
    || /\.(?:pem|key|pfx|p12)$/.test(base)
    || /^(?:credentials|secrets)(?:\.(?:json|toml|ya?ml|ini))?$/.test(base)
}
