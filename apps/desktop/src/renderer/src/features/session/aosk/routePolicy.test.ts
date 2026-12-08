import { it, expect } from 'vitest'
import { migrateRoleRoutes, routeId, selectAoskRoute, sessionRoleRoute, type RoleRoute } from './routePolicy'

const sub: RoleRoute = { source: 'codex', model: 'small' }
const api: RoleRoute = { source: 'custom', providerId: 'fixture', model: 'large' }

it('follows the actual conversation, or uses one explicit channel with no fallback', () => {
  expect(selectAoskRoute('', sub, [api])).toBe(sub)
  expect(selectAoskRoute(routeId(api), sub, [sub, api])).toBe(api)
  expect(selectAoskRoute(routeId(api), sub, [sub])).toBeNull()
  expect(selectAoskRoute('', null, [api])).toBeNull()
})

it('upgrades the reported manual configuration with only the supervisor pinned to all roles', () => {
  const choice = migrateRoleRoutes({ mode: 'manual', pins: { supervise: routeId(sub), intent: '' } })
  expect(choice).toBe(routeId(sub))
  expect(selectAoskRoute(choice, api, [sub, api])).toBe(sub)
})

it('preserves matching legacy picks but does not guess which conflicting route to use', () => {
  expect(migrateRoleRoutes({ mode: 'mixed', pins: { plan: routeId(api), judge: routeId(api) } })).toBe(routeId(api))
  expect(migrateRoleRoutes({ mode: 'mixed', pins: { plan: routeId(api), judge: routeId(sub) } })).toBe('')
  expect(migrateRoleRoutes({ mode: 'auto', pins: { judge: routeId(sub) } })).toBe('')
  expect(migrateRoleRoutes({ mode: 'manual', pins: { unknown: 'x', judge: 42 } })).toBe('')
  expect(migrateRoleRoutes(null)).toBe('')
})

it('uses the selected Codex session even before optional assistant catalogs load', () => {
  expect(sessionRoleRoute({ engine: 'codex', channel: 'self', model: 'chosen', effort: 'high' }, []))
    .toEqual({ source: 'codex', model: 'chosen' })
})

it('does not switch the selected paid group or custom endpoint', () => {
  const available = [{ source: 'custom' as const, providerId: 'b', model: 'm' }, { source: 'platform' as const, model: 'm' }]
  expect(sessionRoleRoute({ engine: 'codex', channel: 'custom:a', model: 'm', effort: null }, available)).toBeNull()
  expect(sessionRoleRoute({ engine: 'codex', channel: 'platform:1', model: 'm', effort: null }, available))
    .toEqual({ source: 'platform', model: 'm', groupId: '1' })
})
