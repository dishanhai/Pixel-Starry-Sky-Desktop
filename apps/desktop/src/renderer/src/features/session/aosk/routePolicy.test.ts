import { it, expect } from 'vitest'
import { chooseRoleRoute, fallbackModel, parsePreference, routeId, type RoleRoute } from './routePolicy'

const sub: RoleRoute = { source: 'codex', model: 'small' }
const api: RoleRoute = { source: 'custom', providerId: 'fixture', model: 'large' }
it('uses the catalog default only on an auto-selected missing model, never on quota or route denial', () => {
  const auto = { mode: 'auto' as const, pins: {} }
  expect(fallbackModel('plan', auto, sub, 'model', 'normal')).toBe('normal')
  for (const failure of ['usageLimit', 'route', 'balance', 'rateLimit', 'notAuthorized', 'network'])
    expect(fallbackModel('plan', auto, sub, failure, 'normal')).toBeNull()
  expect(fallbackModel('plan', { mode: 'manual', pins: {} }, sub, 'model', 'normal')).toBeNull()
})
it('follows the configured channel only in automatic mode', () => {
  expect(chooseRoleRoute({ mode: 'auto', pins: { judge: routeId(api) } }, 'judge', sub, [sub, api])).toEqual(sub)
  expect(chooseRoleRoute({ mode: 'auto', pins: {} }, 'judge', null, [api])).toBeNull()
})
it('respects a removed endpoint or unbound manual role', () => {
  const removed = { mode: 'mixed' as const, pins: { judge: routeId(api) } }
  expect(chooseRoleRoute(removed, 'judge', sub, [sub])).toBeNull()
  expect(chooseRoleRoute(removed, 'supervise', sub, [sub])).toEqual(sub)
  expect(chooseRoleRoute({ mode: 'manual', pins: {} }, 'plan', sub, [sub])).toBeNull()
  expect(chooseRoleRoute(removed, 'judge', sub, [sub, api])).toEqual(api)
})
it('validates persisted roles and strategy', () => {
  expect(parsePreference({ mode: 'invalid', pins: { unknown: 'x', judge: 42, plan: routeId(sub) } })).toEqual({
    mode: 'auto',
    pins: { plan: routeId(sub) },
  })
})
