import type { AiSource } from '../../../../../shared/types/ai'
import type { ExecutionRoute } from '../../../../../shared/aosk'
import { AOSK_ROLES } from '../../../../../shared/types/ai'

export interface RoleRoute {
  source: AiSource
  model: string
  providerId?: string
  groupId?: string
}

/** Auto mode stays on the session's selected engine/account or exact configured gateway. */
export function sessionRoleRoute(
  binding: ExecutionRoute | null,
  available: readonly RoleRoute[],
): RoleRoute | null {
  if (!binding) return null
  const { engine, channel, model } = binding
  if (channel === 'self')
    return engine === 'codex' || engine === 'claude' || engine === 'antigravity'
      ? { source: engine, model: model ?? '' }
      : null
  if (channel.startsWith('custom:'))
    return available.find(r => r.source === 'custom' && r.providerId === channel.slice(7) &&
      (model === null || r.model === model)) ?? null
  if (channel.startsWith('platform:') && model && available.some(r => r.source === 'platform' && r.model === model))
    return { source: 'platform', model, groupId: channel.slice(9) }
  return null
}

export const routeId = (r: RoleRoute): string => JSON.stringify([r.source, r.providerId ?? null, r.model])

/** Preserve a single old explicit choice. Conflicting old choices follow the session. */
export function migrateRoleRoutes(value: unknown): string {
  const old = value as { mode?: unknown; pins?: Record<string, unknown> } | null
  if (old?.mode !== 'manual' && old?.mode !== 'mixed') return ''
  const unique = new Set(AOSK_ROLES.map(role => old.pins?.[role])
    .filter((pin): pin is string => typeof pin === 'string' && pin.length > 0 && pin.length <= 500))
  return unique.size === 1 ? [...unique][0]! : ''
}

export function selectAoskRoute(
  choice: string,
  automatic: RoleRoute | null,
  options: readonly RoleRoute[],
): RoleRoute | null {
  return choice ? options.find(route => routeId(route) === choice) ?? null : automatic
}
