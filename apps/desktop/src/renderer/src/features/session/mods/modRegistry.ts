/** Data only: mods may compose these native slots, never supply renderer code, CSS, network URLs or commands. */
export const SLOT_IDS = [
  'requests', 'changes', 'progress', 'supervisor', 'checks', 'agents', 'context', 'usage',
  'routing', 'transport', 'hooks', 'aosk', 'git', 'outputs', 'goal', 'mcp', 'timeline',
] as const
export const ACTION_IDS = ['model', 'latestChange', 'approval', 'latestReply'] as const
export type Slot = (typeof SLOT_IDS)[number]
export type Action = (typeof ACTION_IDS)[number]
export type Density = 'compact' | 'standard' | 'wide'
export interface Mod {
  version: 1
  id: string
  name: string
  density: Density
  slots: Slot[]
  actions: Action[]
  expanded: Slot[]
}
export const PRESETS: readonly Mod[] = [
  { version: 1, id: 'compact', name: 'compact', density: 'compact',
    slots: ['changes', 'progress', 'routing'], actions: ['latestChange', 'model'], expanded: [] },
  { version: 1, id: 'audit', name: 'audit', density: 'standard',
    slots: ['progress', 'changes', 'supervisor', 'checks', 'git', 'aosk', 'outputs', 'timeline'],
    actions: ['latestChange', 'approval', 'latestReply'], expanded: ['progress'] },
  { version: 1, id: 'observer', name: 'observer', density: 'wide',
    slots: ['requests', 'transport', 'routing', 'usage', 'agents', 'context', 'mcp'],
    actions: ['model', 'approval', 'latestReply'], expanded: ['requests'] },
]
export interface ModPrefs { selected: string | null; profiles: Mod[] }
export const EMPTY_PREFS: ModPrefs = { selected: null, profiles: [] }
export const MAX_CUSTOM = 8
const builtin = (id: string) => PRESETS.some(p => p.id === id)
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
function list<T extends string>(v: unknown, allowed: readonly T[]): v is T[] {
  return Array.isArray(v) && v.length <= allowed.length && new Set(v).size === v.length && v.every(id => allowed.includes(id))
}
export function validMod(raw: unknown): raw is Mod {
  return record(raw) && Object.keys(raw).every(k => ['version', 'id', 'name', 'density', 'slots', 'actions', 'expanded'].includes(k))
    && raw.version === 1 && typeof raw.id === 'string' && /^[a-z][a-z0-9-]{0,31}$/.test(raw.id)
    && typeof raw.name === 'string' && raw.name.trim().length > 0 && raw.name.length <= 40 && !/[\u0000-\u001f]/.test(raw.name)
    && ['compact', 'standard', 'wide'].includes(String(raw.density)) && list(raw.slots, SLOT_IDS)
    && list(raw.actions, ACTION_IDS) && list(raw.expanded, raw.slots)
}
export function profiles(prefs: ModPrefs): Mod[] {
  return [...PRESETS.map(p => prefs.profiles.find(v => v.id === p.id) ?? p), ...prefs.profiles.filter(p => !builtin(p.id))]
}
export const activeMod = (prefs: ModPrefs) => profiles(prefs).find(p => p.id === prefs.selected)
export function registerMod(prefs: ModPrefs, mod: Mod, importing = false): ModPrefs | null {
  if (!validMod(mod)) return null
  const others = prefs.profiles.filter(p => p.id !== mod.id)
  if (importing && (builtin(mod.id) || others.length !== prefs.profiles.length)) return null
  if (!builtin(mod.id) && others.filter(p => !builtin(p.id)).length >= MAX_CUSTOM) return null
  return { selected: mod.id, profiles: [...others, mod] }
}
export function readPrefs(value: unknown): ModPrefs {
  if (!record(value) || !Array.isArray(value.profiles)) return EMPTY_PREFS
  let p = EMPTY_PREFS
  for (const m of value.profiles.slice(0, MAX_CUSTOM + PRESETS.length)) if (validMod(m)) p = registerMod(p, m) ?? p
  return { ...p, selected: profiles(p).some(m => m.id === value.selected) ? value.selected as string : null }
}
export function move<T extends string>(ids: T[], id: T, delta: -1 | 1): T[] {
  const i = ids.indexOf(id), j = i + delta
  if (i < 0 || j < 0 || j >= ids.length) return ids
  const next = ids.slice()
  next[i] = next[j]!
  next[j] = id
  return next
}
export function toggle<T extends string>(ids: T[], id: T): T[] {
  return ids.includes(id) ? ids.filter(v => v !== id) : [...ids, id]
}
export function toggleSlot(mod: Mod, id: Slot): Mod {
  const slots = toggle(mod.slots, id)
  return { ...mod, slots, expanded: mod.expanded.filter(v => slots.includes(v)) }
}
