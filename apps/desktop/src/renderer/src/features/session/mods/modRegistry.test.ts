import { describe, expect, it } from 'vitest'
import { activeMod, ACTION_IDS, EMPTY_PREFS, MAX_CUSTOM, move, PRESETS, profiles, readPrefs, registerMod, toggleSlot, validMod, type Mod } from './modRegistry'
const [compact, audit, observer] = PRESETS as [Mod, Mod, Mod]
const custom: Mod = { ...compact, id: 'my-layout', name: 'My layout' }
describe('declarative Codex Mods', () => {
  it('defaults to unmodified native and provides three distinct native compositions', () => {
    expect(activeMod(EMPTY_PREFS)).toBeUndefined()
    expect(PRESETS.every(validMod)).toBe(true)
    expect(new Set(PRESETS.map(p => p.slots[0])).size).toBe(3)
    expect(compact.expanded).toEqual([])
    expect(audit.expanded).toEqual(['progress'])
    expect(observer.expanded).toEqual(['requests'])
    expect(new Set(ACTION_IDS).size).toBe(ACTION_IDS.length)
  })
  it.each([
    { version: 2 }, { slots: ['shell'] }, { expanded: ['requests'] }, { actions: ['approve'] }, { actions: ['model','model'] },
    { id: '../foo' }, { density: 'scripted' }, { name: ' ' }, { renderer: 'script' }, { css: 'rule' }, { script: 'test' },
  ])('rejects unregistered fields, permissions and malformed layouts: %j', invalid => expect(validMod({ ...custom, ...invalid })).toBe(false))
  it('imports only new names, caps custom profiles, never mutates bundled defaults', () => {
    let p = registerMod(EMPTY_PREFS, custom, true)!
    expect(registerMod(p, compact, true)).toBeNull()
    expect(registerMod(p, custom, true)).toBeNull()
    for (let n = 1; n < MAX_CUSTOM; n++) p = registerMod(p, { ...custom, id: 'test-' + n }, true)!
    expect(registerMod(p, { ...custom, id: 'test-overflow' }, true)).toBeNull()
    expect(registerMod(p, { ...custom, density: 'wide' })?.profiles.length).toBe(MAX_CUSTOM)
    const saved = registerMod(p, { ...observer, actions: [] })!
    expect(profiles(saved).find(m => m.id === 'observer')?.actions).toEqual([])
    expect(observer.actions).toContain('model')
  })
  it('drops invisible disclosure and preserves exact order on storage round-trip', () => {
    const mod = toggleSlot({ ...observer, slots: move(observer.slots, 'transport', -1) }, 'requests')
    expect(mod.slots[0]).toBe('transport'); expect(mod.expanded).toEqual([])
    const p = registerMod(EMPTY_PREFS, mod)!
    expect(readPrefs(JSON.parse(JSON.stringify(p)))).toEqual(p)
    expect(move(mod.slots, 'requests', -1)).toBe(mod.slots)
  })
  it('recovers from stale selection or malformed storage without touching native preferences', () => {
    expect(activeMod(readPrefs({ profiles: [null, { prototype: true }], selected: 'deleted' }))).toBeUndefined()
    expect(readPrefs('bad')).toEqual(EMPTY_PREFS)
  })
})
