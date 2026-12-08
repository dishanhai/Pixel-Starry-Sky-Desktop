// 标签栏上概况的两个按钮：全部折叠 / 展开，滑杆图标选显示哪些分组
import { useRef, useState } from 'react'
import { ArrowDown, ArrowUp, ChevronsDownUp, ChevronsUpDown, GripVertical, Pin, SlidersHorizontal } from 'lucide-react'
import { IconButton, Popover, Switch } from '@/ui'
import { useI18n } from '@/i18n/I18nProvider'
import { tr } from '@/i18n/core'
import { FOLDABLE_IDS, OVERVIEW_SECTIONS } from './OverviewPanel'
import {
  INSPECTOR_DENSITIES,
  INSPECTOR_LAYOUTS,
  orderedOverview,
  type InspectorDensity,
  type InspectorLayout,
} from './overviewModel'
import { useOverviewActions, useOverviewPrefs, useOverviewScopeMode, type OverviewScopeMode } from './overviewPrefs'

export function OverviewMenuButton() {
  useI18n()
  const prefs = useOverviewPrefs()
  const overviewPrefs = useOverviewActions()
  const scope = useOverviewScopeMode()
  const { hidden, collapsed, pinned = [] } = prefs
  const ordered = orderedOverview(OVERVIEW_SECTIONS, { ...prefs, layout: 'default' }).filter(module => !module.required)
  const ids = ordered.map(module => module.id)
  const dragging = useRef<string | null>(null)
  const [search, setSearch] = useState('')
  const [open, setOpen] = useState(false)
  const anchor = useRef<HTMLButtonElement>(null)
  const folded = FOLDABLE_IDS.every(id => collapsed.includes(id))
  return (
    <>
      {/* 全部折叠成速览：每组一行摘要；「要处理」不收 */}
      <IconButton
        icon={folded ? ChevronsUpDown : ChevronsDownUp}
        label={tr(folded ? 'overview.unfoldAll' : 'overview.foldAll')}
        size={28}
        iconSize={15}
        onClick={() => overviewPrefs.setAllCollapsed(FOLDABLE_IDS, !folded)}
      />
      <IconButton
        ref={anchor}
        icon={SlidersHorizontal}
        label={tr('overview.customize')}
        size={28}
        iconSize={15}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      />
      <Popover
        open={open}
        onClose={() => setOpen(false)}
        anchor={anchor}
        align="end"
        bare
        role="dialog"
        aria-label={tr('overview.menuTitle')}
        className="w-[278px] max-w-[calc(100vw-1rem)] p-1.5"
      >
        <div className="px-1.5 pt-0.5 pb-1 text-meta text-fg-muted">{tr('overview.menuTitle')}</div>
        <select
          aria-label={tr('overview.inspectorLayoutScope')}
          value={
            (scope.value === 'project' && !scope.context.project) ||
            (scope.value === 'session' && !scope.context.session)
              ? 'global'
              : scope.value
          }
          onChange={event => scope.setValue(event.target.value as OverviewScopeMode)}
          className="mb-1 w-full rounded-md bg-ov-chip px-2 py-1 text-meta text-fg"
        >
          <option value="global">{tr('overview.inspectorLayoutGlobal')}</option>
          <option value="project" disabled={!scope.context.project}>
            {tr('overview.inspectorLayoutProject')}
          </option>
          <option value="session" disabled={!scope.context.session}>
            {tr('overview.inspectorLayoutSession')}
          </option>
        </select>
        <div className="mb-1 grid grid-cols-2 gap-1">
          <select
            aria-label={tr('overview.inspectorLayoutPreset')}
            value={prefs.layout ?? 'default'}
            onChange={event => overviewPrefs.setLayout(event.target.value as InspectorLayout)}
            className="min-w-0 rounded-md bg-ov-chip px-1 py-1 text-meta text-fg"
          >
            {(Object.keys(INSPECTOR_LAYOUTS) as InspectorLayout[]).map(value => (
              <option key={value} value={value}>
                {tr(`overview.inspectorPreset.${value}`)}
              </option>
            ))}
          </select>
          <select
            aria-label={tr('overview.inspectorLayoutDensity')}
            value={prefs.density ?? 'standard'}
            onChange={event => overviewPrefs.setDensity(event.target.value as InspectorDensity)}
            className="min-w-0 rounded-md bg-ov-chip px-1 py-1 text-meta text-fg"
          >
            {INSPECTOR_DENSITIES.map(value => (
              <option key={value} value={value}>
                {tr(`overview.inspectorDensity.${value}`)}
              </option>
            ))}
          </select>
        </div>
        <input
          aria-label={tr('overview.inspectorSearch')}
          placeholder={tr('overview.inspectorSearch')}
          value={search}
          onChange={event => setSearch(event.target.value)}
          className="mb-1 w-full rounded-md bg-ov-chip px-2 py-1 text-meta text-fg"
        />
        <div className="max-h-[50vh] overflow-y-auto">
          {ordered.map(({ id, title }, index) => {
            const name = tr(title)
            if (search && !name.toLowerCase().includes(search.trim().toLowerCase())) return null
            const move = (offset: number) => {
              const other = ids[index + offset]
              if (other) overviewPrefs.move(id, other, ids)
            }
            return (
              <div
                key={id}
                className="flex min-h-8 items-center gap-1 rounded-md px-1 text-list hover:bg-hover"
                onDragOver={event => {
                  if (dragging.current) event.preventDefault()
                }}
                onDrop={event => {
                  if (!dragging.current) return
                  event.preventDefault()
                  overviewPrefs.move(dragging.current, id, ids)
                  dragging.current = null
                }}
              >
                <span
                  aria-hidden
                  draggable
                  className="cursor-grab text-fg-faint"
                  onDragStart={event => {
                    dragging.current = id
                    event.dataTransfer.setData('text/plain', id)
                  }}
                  onDragEnd={() => {
                    dragging.current = null
                  }}
                >
                  <GripVertical size={13} />
                </span>
                <span className="min-w-0 flex-1 truncate" title={name}>
                  {name}
                </span>
                <IconButton
                  icon={Pin}
                  size={23}
                  iconSize={13}
                  label={tr(pinned.includes(id) ? 'overview.inspectorUnpin' : 'overview.inspectorPin', { name })}
                  aria-pressed={pinned.includes(id)}
                  onClick={() => overviewPrefs.togglePinned(id)}
                />
                <IconButton
                  icon={ArrowUp}
                  size={22}
                  iconSize={12}
                  label={tr('overview.inspectorUp', { name })}
                  disabled={index === 0}
                  onClick={() => move(-1)}
                />
                <IconButton
                  icon={ArrowDown}
                  size={22}
                  iconSize={12}
                  label={tr('overview.inspectorDown', { name })}
                  disabled={index === ids.length - 1}
                  onClick={() => move(1)}
                />
                <Switch
                  size="sm"
                  label={name}
                  checked={!hidden.includes(id)}
                  onChange={() => overviewPrefs.toggleHidden(id)}
                />
              </div>
            )
          })}
        </div>
        <div className="mt-1 border-t border-line-subtle px-1.5 pt-1 pb-px">
          <button
            type="button"
            onClick={overviewPrefs.reset}
            className="press h-6 rounded-sm px-0.5 text-meta text-accent-fg hover:underline"
          >
            {tr('overview.reset')}
          </button>
        </div>
      </Popover>
    </>
  )
}
