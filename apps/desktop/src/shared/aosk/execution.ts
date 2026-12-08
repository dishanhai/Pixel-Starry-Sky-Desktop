import {
  EFFORTS,
  type Effort,
  type EngineModel,
  type QueueSettings,
  type SessionFlags,
  type SessionRecord,
} from '@pixelsky/protocol'
import type { ExecutionRoute, Preference } from './types'

export function isExecutionRoute(value: unknown): value is ExecutionRoute {
  const v = value as Partial<ExecutionRoute> | null
  return (
    !!v &&
    ['claude', 'codex', 'pixel', 'antigravity'].some(e => e === v.engine) &&
    typeof v.channel === 'string' &&
    /^(self|(?:platform|custom):[\w.-]{1,128})$/.test(v.channel) &&
    (v.model === null || (typeof v.model === 'string' && !!v.model.trim() && v.model.length <= 200)) &&
    (v.effort === null || EFFORTS.some(e => e === v.effort))
  )
}

export type StageModel = Pick<EngineModel, 'id' | 'efforts'> & Partial<Pick<EngineModel, 'label' | 'resolved' | 'isDefault'>>

type BoundSession = Pick<SessionRecord, 'engine' | 'model' | 'effort' | 'platform' | 'provider' | 'nextEngine'>
export function currentChannel(r: Pick<BoundSession, 'platform' | 'provider'>): string {
  return r.platform ? 'platform:' + r.platform.groupId : r.provider ? 'custom:' + r.provider.id : 'self'
}

export function allowedEfforts(
  model: string | null,
  current: string | null,
  models: readonly StageModel[],
  flags?: Pick<SessionFlags, 'efforts'>,
): readonly Effort[] {
  if (flags?.efforts?.model === model && model === current) return flags.efforts.efforts
  const entry =
    models.find(m => m.id === model || m.resolved === model) ?? (model === null ? models.find(m => m.isDefault) : null)
  return entry?.efforts ?? []
}

/** Only the host record supplies credentials, group, account and engine. */
export function executionSettings(
  route: ExecutionRoute | undefined,
  r: BoundSession,
  models: readonly StageModel[],
  flags?: Pick<SessionFlags, 'efforts'>,
  gatewayModels: readonly StageModel[] = [],
): QueueSettings | undefined {
  if (!route) return undefined
  if (
    !isExecutionRoute(route) ||
    route.engine !== r.engine ||
    route.channel !== currentChannel(r) ||
    (r.nextEngine && r.nextEngine !== r.engine)
  )
    throw Error('AOSK_REJECTED: Execution channel or engine changed')
  const allowed = route.channel === 'self' ? models : gatewayModels
  if (route.model !== r.model && !allowed.some(m => m.id === route.model))
    throw Error('AOSK_REJECTED: Stage model is no longer available on this channel')
  if (route.effort !== null && !allowedEfforts(route.model, r.model, allowed, flags).includes(route.effort))
    throw Error('AOSK_REJECTED: Selected reasoning effort is unavailable')
  return {
    engine: r.engine,
    platform: r.platform ?? null,
    provider: r.provider ?? null,
    model: route.model,
    effort: route.effort,
  }
}

/** Restrict automatic model choices to the existing authorized source. Economics is inferred from catalog names only. */
export function recommendExecution(
  r: ExecutionRoute,
  models: readonly StageModel[],
  flags: Pick<SessionFlags, 'efforts'> | undefined,
  preference: Preference,
): ExecutionRoute {
  const channel = r.channel
  const owned = channel === 'self' ? models : []
  const economical = owned.find(m => /\b(mini|haiku|flash|small)\b/i.test(m.id))
  const model = preference === 'economy' && economical ? economical.id : r.model
  const levels = allowedEfforts(model, r.model, owned, flags)
  const ordered = EFFORTS.filter(e => levels.includes(e))
  const effort =
    preference === 'quality'
      ? ordered.includes('high')
        ? 'high'
        : ordered.at(-1)
      : preference === 'economy'
        ? ordered[0]
        : r.effort && levels.includes(r.effort)
          ? r.effort
          : ordered.find(e => e === 'medium')
  return { engine: r.engine, channel, model, effort: effort ?? null }
}
