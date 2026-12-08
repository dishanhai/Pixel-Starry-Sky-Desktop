import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Check, FileDiff, LocateFixed, Orbit, PanelsTopLeft, ShieldCheck } from 'lucide-react'
import { useI18n } from '@/i18n/I18nProvider'
import { tr, type TranslationKey } from '@/i18n/core'
import { IconButton, Popover } from '@/ui'
import { useEngineState, requestSourceAction } from '@/features/engine'
import { navigateToItem } from '@/features/search/navigation'
import { locateApproval } from '../live/approvals/focus'
import { ACTION_IDS, SLOT_IDS, PRESETS, profiles, activeMod, move, registerMod, toggle, toggleSlot, validMod,
  type Action, type Mod, type ModPrefs, type Slot } from './modRegistry'
import { updateMods } from './useMods'

const nativeTitles: Record<Slot, TranslationKey> = {
  requests: 'mods.request', changes: 'overview.changes', progress: 'session.progress.title', supervisor: 'overview.aosk.supervisor',
  checks: 'overview.workChecks', agents: 'overview.inspectorAgents', context: 'overview.ctxBackground',
  usage: 'overview.inspectorUsage', routing: 'overview.inspectorRouting', transport: 'overview.inspectorTransport',
  hooks: 'overview.inspectorHooks', aosk: 'overview.aosk.orchestration', git: 'overview.workGit', outputs: 'overview.outputs',
  goal: 'overview.inspectorGoal', mcp: 'overview.connectors', timeline: 'overview.inspectorTimeline',
}
const ICONS = { model: Orbit, latestChange: FileDiff, approval: ShieldCheck, latestReply: LocateFixed }
const field = 'w-full rounded-md border border-line bg-app px-2 py-1 text-list text-fg'
const btn = 'press rounded-md border border-line px-2 py-1 text-meta font-medium text-fg hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-45'
const heading = 'my-1 text-label font-semibold text-fg-secondary'
export const nameOf = (mod: Mod) => mod.id === 'compact' || mod.id === 'audit' || mod.id === 'observer' ? tr(`mods.${mod.id}`) : mod.name

export function ModActions({ sessionId, ids, active }: { sessionId: string; ids: Action[]; active: boolean }) {
  // Find navigation anchors when a structural item changes, not for every streamed character.
  const read = useMemo(() => {
    let length = -1, head: string | undefined, tail: string | undefined
    let change: string | undefined, reply: string | undefined
    return (s: ReturnType<typeof import('@/features/engine').getEngineState>) => {
      const items = active && s.snapshots[sessionId]?.items
      if (!items) return undefined
      const first = items[0]?.id, last = items.at(-1)?.id
      if (length !== items.length || head !== first || tail !== last) {
        const append = length >= 0 && length < items.length && first === head && (!length || items[length - 1]?.id === tail)
        if (!append) { change = undefined; reply = undefined }
        for (let i = append ? length : 0; i < items.length; i++) {
          const item = items[i]!
          if (item.kind === 'file_change') change = item.id
          else if (item.kind === 'assistant') reply = item.id
        }
        length = items.length; head = first; tail = last
      }
      return { change, reply }
    }
  }, [sessionId, active])
  const change = useEngineState(s => read(s)?.change)
  const reply = useEngineState(s => read(s)?.reply)
  const approval = useEngineState(s => active ? s.snapshots[sessionId]?.pending[0]?.requestId : undefined)
  if (!ids.length) return null
  const targets = { model: true, latestChange: change, latestReply: reply, approval }
  const act = (id: Action) => {
    if (!active) return
    if (id === 'model') requestSourceAction(sessionId, 'open-menu')
    else if (id === 'approval' && approval) locateApproval(sessionId, approval)
    else if (id === 'latestChange' && change) navigateToItem(sessionId, change)
    else if (id === 'latestReply' && reply) navigateToItem(sessionId, reply)
  }
  return <div role="group" aria-label={tr('mods.actions')} data-mod-actions
    className="flex shrink-0 flex-wrap items-center gap-1 border-b border-line-subtle px-2 pb-1.5">
    {ids.map(id => { const Icon = ICONS[id]; return <button key={id} type="button" data-mod-action={id}
      className={btn + ' inline-flex items-center gap-1'} disabled={!active || !targets[id]} onClick={() => act(id)}>
      <Icon size={13} aria-hidden />{tr(`mods.${id}`)}
    </button> })}
  </div>
}

export function ModMenu({ prefs }: { prefs: ModPrefs }) {
  useI18n()
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLButtonElement>(null)
  const select = useRef<HTMLSelectElement>(null)
  const mod = activeMod(prefs)
  const [json, setJson] = useState('')
  const [error, setError] = useState(false)
  useEffect(() => { if (open) select.current?.focus() }, [open])
  function close() { setOpen(false); anchor.current?.focus({ preventScroll: true }) }
  function edit(fn: (m: Mod) => Mod) {
    updateMods(p => { const m = activeMod(p); return m ? registerMod(p, fn(m)) ?? p : p })
  }
  const builtin = PRESETS.some(m => m.id === mod?.id)
  return <>
    <button ref={anchor} type="button" data-mod-menu aria-haspopup="dialog" aria-expanded={open}
      aria-label={tr('mods.manage')} title={tr('mods.manage')}
      className="press inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-meta font-medium text-fg hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent"
      onClick={() => setOpen(!open)}><PanelsTopLeft size={14} strokeWidth={1.7} aria-hidden />Mods</button>
    <Popover open={open} onClose={close} anchor={anchor} align="end" bare role="dialog"
      aria-label={tr('mods.manage')} className="w-[300px] max-w-[calc(100vw-1rem)] p-2">
      <div data-mod-settings onKeyDown={e => {
        if (e.key === 'Escape' && !e.nativeEvent.isComposing) { e.stopPropagation(); close() }
      }} className="max-h-[min(65vh,34rem)] overflow-y-auto px-0.5 pb-0.5 text-list">
        <label className="block"><span className={heading}>{tr('mods.layout')}</span>
          <select ref={select} data-mod-preset className={field} value={prefs.selected ?? ''}
            onChange={e => { const id = e.currentTarget.value; updateMods(p => ({ ...p, selected: id || null })) }}>
            <option value="">{tr('mods.original')}</option>
            {profiles(prefs).map(m => <option key={m.id} value={m.id}>{nameOf(m)}</option>)}
          </select>
        </label>
        <p className="py-1.5 text-meta text-fg-muted">{tr('mods.scope')}</p>
        {mod && <details key={mod.id} className="border-t border-line-subtle py-1">
          <summary className="cursor-pointer font-medium text-fg">{tr('mods.edit')}</summary>
          <h4 className={heading}>{tr('mods.actions')}</h4>
          <OrderRows ids={ACTION_IDS} selected={mod.actions} title={id => tr(`mods.${id}`)}
            change={id => edit(m => ({ ...m, actions: toggle(m.actions, id) }))}
            shift={(id, by) => edit(m => ({ ...m, actions: move(m.actions, id, by) }))} />
          <h4 className={heading}>{tr('mods.slots')}</h4>
          <OrderRows ids={SLOT_IDS} selected={mod.slots} title={id => tr(nativeTitles[id])}
            change={id => edit(m => toggleSlot(m, id))} shift={(id, by) => edit(m => ({ ...m, slots: move(m.slots, id, by) }))} />
          <label className="my-1 block"><span className={heading}>{tr('overview.inspectorLayoutDensity')}</span>
            <select aria-label={tr('overview.inspectorLayoutDensity')} className={field} value={mod.density}
              onChange={e => { const density = e.currentTarget.value as Mod['density']; edit(m => ({ ...m, density })) }}>
              {(['compact','standard','wide'] as const).map(v => <option key={v} value={v}>{tr(`overview.inspectorDensity.${v}`)}</option>)}
            </select>
          </label>
          <button type="button" className={btn} onClick={() => updateMods(p => ({ selected: builtin ? mod.id : null, profiles: p.profiles.filter(m => m.id !== mod.id) }))}>
            {tr(builtin ? 'mods.reset' : 'mods.remove')}
          </button>
        </details>}
        <details className="border-t border-line-subtle py-1">
          <summary className="cursor-pointer font-medium text-fg">{tr('mods.import')}</summary>
          <textarea className={field + ' my-1 h-28 font-mono'} aria-label={tr('mods.json')} value={json} maxLength={8192}
            onChange={e => { setJson(e.currentTarget.value); setError(false) }} spellCheck={false} />
          <div className="flex gap-1"><button type="button" className={btn}
            onClick={() => { setJson(JSON.stringify({ ...(mod ?? PRESETS[0]), id: 'my-workspace', name: 'My workspace' }, null, 2)); setError(false) }}>{tr('mods.example')}</button>
          <button type="button" disabled={!json.trim()} className={btn} onClick={() => {
            let m: unknown
            try { m = JSON.parse(json) } catch { setError(true); return }
            if (!validMod(m) || !registerMod(prefs, m, true)) { setError(true); return }
            const draft = m
            updateMods(p => registerMod(p, draft, true) ?? p)
            setJson(''); setError(false)
          }}><Check size={12} className="mr-1 inline" aria-hidden />{tr('mods.apply')}</button></div>
          {error && <p role="alert" className="my-1 text-meta text-danger">{tr('mods.invalid')}</p>}
        </details>
      </div>
    </Popover>
  </>
}

function OrderRows<T extends string>({ ids, selected, title, change, shift }: {
  ids: readonly T[]; selected: T[]; title(id: T): string; change(id: T): void; shift(id: T, by: -1 | 1): void
}) {
  return <div>{[...selected, ...ids.filter(id => !selected.includes(id))].map((id, index) => {
    const name = title(id), on = selected.includes(id)
    return <div className="flex min-h-7 items-center gap-1 border-b border-line-subtle last:border-none" key={id}>
      <label className="flex flex-1 items-center gap-2 text-fg-secondary"><input data-mod-choice={id} type="checkbox" checked={on} onChange={() => change(id)} />{name}</label>
      {on && <><IconButton icon={ArrowUp} size={23} label={tr('mods.moveUp', { name })} disabled={index === 0} onClick={() => shift(id, -1)} />
        <IconButton icon={ArrowDown} size={23} label={tr('mods.moveDown', { name })} disabled={index === selected.length - 1} onClick={() => shift(id, 1)} /></>}
    </div>
  })}</div>
}
