// Independent global, project and session layouts. Existing global preference keys are migrated in place.
import { createContext, useContext, useSyncExternalStore } from 'react'
import {
  DEFAULT_OVERVIEW_PREFS,
  parseOverviewPrefs,
  type OverviewPrefs,
  type InspectorLayout,
  type InspectorDensity,
} from './overviewModel'

// 旧键只迁移「隐藏」，新卡片按当前默认状态折叠。
const KEY = 'pixelsky.overview.sections.v3'
const V2 = 'pixelsky.overview.sections.v2'
const OLD_KEY = 'pixelsky.overview.sections'

function read(): OverviewPrefs {
  try {
    const text = localStorage.getItem(KEY)
    if (text) return parseOverviewPrefs(JSON.parse(text))
    const v2 = localStorage.getItem(V2)
    if (v2) {
      const prefs = parseOverviewPrefs(JSON.parse(v2))
      const collapsed = [
        ...prefs.collapsed,
        'goal',
        'routing',
        'agents',
        'transport',
        'hooks',
        'workflow',
        'memory',
        'processes',
        'timeline',
        'checkpoints',
        'performance',
        'queue',
        'git',
        'telemetry',
      ]
      if (prefs.collapsed.includes('status')) collapsed.push('usage', 'loaded')
      return { ...prefs, collapsed: [...new Set(collapsed)] }
    }
    const old = localStorage.getItem(OLD_KEY)
    return old
      ? { ...DEFAULT_OVERVIEW_PREFS, hidden: parseOverviewPrefs(JSON.parse(old)).hidden }
      : DEFAULT_OVERVIEW_PREFS
  } catch {
    return DEFAULT_OVERVIEW_PREFS
  }
}

export type OverviewScopeMode = 'global' | 'project' | 'session'
export const OverviewScope = createContext<{ project?: string; session?: string }>({})
const SCOPE_MODE = KEY + '.scope'
const overrides = new Map<string, OverviewPrefs | null>()
let global: OverviewPrefs | null = null
let mode: OverviewScopeMode = 'global'
try {
  const saved = localStorage.getItem(SCOPE_MODE)
  if (saved === 'project' || saved === 'session') mode = saved
} catch {
  /* The global layout is always available. */
}
const listeners = new Set<() => void>()
function current(key = ''): OverviewPrefs {
  global ??= read()
  if (!key) return global
  if (!overrides.has(key)) {
    let saved: OverviewPrefs | null = null
    try {
      const text = localStorage.getItem(KEY + ':' + key)
      if (text) saved = parseOverviewPrefs(JSON.parse(text))
    } catch {
      /* Inherit the global layout. */
    }
    overrides.set(key, saved)
  }
  return overrides.get(key) ?? global
}

function set(next: OverviewPrefs, key = ''): void {
  if (key) overrides.set(key, next)
  else global = next
  try {
    localStorage.setItem(key ? KEY + ':' + key : KEY, JSON.stringify(next))
  } catch {
    /* Keep the layout for this run. */
  }
  listeners.forEach(fn => fn())
}

function subscribe(callback: () => void): () => void {
  listeners.add(callback)
  return () => {
    listeners.delete(callback)
  }
}

const currentMode = () => mode
export function useOverviewScopeMode() {
  const context = useContext(OverviewScope)
  const value = useSyncExternalStore(subscribe, currentMode, currentMode)
  return {
    context,
    value,
    setValue(next: OverviewScopeMode) {
      mode = next
      try {
        localStorage.setItem(SCOPE_MODE, next)
      } catch {
        /* Session only. */
      }
      listeners.forEach(fn => fn())
    },
  }
}
function useOverviewKey(): string {
  const { value, context } = useOverviewScopeMode()
  const id = value === 'project' ? context.project : value === 'session' ? context.session : null
  return id ? value + ':' + id : ''
}
export function useOverviewPrefs(): OverviewPrefs {
  const key = useOverviewKey()
  return useSyncExternalStore(
    subscribe,
    () => current(key),
    () => current(key),
  )
}

const toggled = (list: string[], id: string): string[] =>
  list.includes(id) ? list.filter(x => x !== id) : [...list, id]

function actions(key: string) {
  const get = () => current(key)
  const save = (p: OverviewPrefs) => set(p, key)
  return {
    toggleCollapsed(id: string): void {
      save({ ...get(), collapsed: toggled(get().collapsed, id) })
    },
    toggleHidden(id: string): void {
      save({ ...get(), hidden: toggled(get().hidden, id) })
    },
    togglePinned(id: string): void {
      save({ ...get(), pinned: toggled(get().pinned ?? [], id) })
    },
    move(id: string, place: string, ids: readonly string[]): void {
      if (id === place || !ids.includes(id) || !ids.includes(place)) return
      const before = ids.indexOf(place) < ids.indexOf(id)
      const order = ids.filter(key => key !== id)
      order.splice(order.indexOf(place) + (before ? 0 : 1), 0, id)
      save({ ...get(), order })
    },
    /** 全部折叠 / 全部展开：「要处理」不收 */
    setAllCollapsed(ids: readonly string[], collapsed: boolean): void {
      save({ ...get(), collapsed: collapsed ? [...ids] : [] })
    },
    setLayout(layout: InspectorLayout): void {
      save({ ...get(), layout })
    },
    setDensity(density: InspectorDensity): void {
      save({ ...get(), density })
    },
    reset(): void {
      save(DEFAULT_OVERVIEW_PREFS)
    },
  }
}

export const overviewPrefs = actions('')
export const useOverviewActions = () => actions(useOverviewKey())
