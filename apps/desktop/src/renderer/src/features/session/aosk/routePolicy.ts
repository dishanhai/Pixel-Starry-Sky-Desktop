import type { AiSource, AoskRole } from '../../../../../shared/types/ai'
import { AOSK_ROLES } from '../../../../../shared/types/ai'

export type RouteMode = 'auto' | 'manual' | 'mixed'
export interface RoutePreference {
  mode: RouteMode
  pins: Partial<Record<AoskRole, string>>
}
export interface RoleRoute {
  source: AiSource
  model: string
  providerId?: string
}

/** Only an unavailable model on an automatically chosen subscription route is eligible. */
export function fallbackModel(
  role: AoskRole,
  prefs: RoutePreference,
  route: RoleRoute,
  problem: string,
  defaultModel: string | undefined,
): string | null {
  if (
    problem !== 'model' ||
    route.source !== 'codex' ||
    prefs.mode === 'manual' ||
    (prefs.mode === 'mixed' && prefs.pins[role]) ||
    !defaultModel ||
    defaultModel === route.model
  )
    return null
  return defaultModel
}
export const routeId = (r: RoleRoute): string => JSON.stringify([r.source, r.providerId ?? null, r.model])
export function parsePreference(value: unknown): RoutePreference {
  const raw = value as Partial<RoutePreference> | null
  const pins: RoutePreference['pins'] = {}
  for (const role of AOSK_ROLES) {
    const value = raw?.pins?.[role]
    if (typeof value === 'string' && value.length <= 500) pins[role] = value
  }
  return { mode: raw?.mode === 'mixed' || raw?.mode === 'manual' ? raw.mode : 'auto', pins }
}

/** Missing pinned routes fail closed. Only the selected AI assist source is eligible for auto-routing. */
export function chooseRoleRoute(
  prefs: RoutePreference,
  role: AoskRole,
  automatic: RoleRoute | null,
  options: readonly RoleRoute[],
): RoleRoute | null {
  if (prefs.mode === 'auto') return automatic
  const pin = prefs.pins[role]
  if (!pin) return prefs.mode === 'mixed' ? automatic : null
  return options.find(r => routeId(r) === pin) ?? null
}
