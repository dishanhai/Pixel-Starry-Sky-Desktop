import { useRef, useState } from 'react'
import { Search, type LucideIcon } from 'lucide-react'
import { Popover } from '@/ui'
import { tr } from '@/i18n/core'
import { cn } from '@/ui/cn'

export interface AddTool {
  id: string
  label: string
  detail?: string
  hint?: string
  icon: LucideIcon
  disabled?: boolean
  run(): void
}

export interface AddToolGroup {
  id: string
  label: string
  tools: AddTool[]
}

export function filterAddTools(groups: AddToolGroup[], query: string): AddToolGroup[] {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  return groups.flatMap(group => {
    const tools = group.tools.filter(tool => {
      const haystack = [group.label, tool.label, tool.detail, tool.hint].join(' ').toLowerCase()
      return terms.every(term => haystack.includes(term))
    })
    return tools.length ? [{ ...group, tools }] : []
  })
}

export function skillInsertion(name: string, before: string): string | null {
  if (!name || /[\s\p{C}]/u.test(name)) return null
  return (before && !/\s$/.test(before) ? ' ' : '') + '$' + name + ' '
}

export function ComposerAddMenu({ open, onClose, groups }: { open: boolean; onClose(): void; groups: AddToolGroup[] }) {
  return <Popover open={open} onClose={onClose} side="top" offset={8} role="dialog"
    aria-label={tr('composer.addTools.title')}
    className="w-[min(34rem,calc(100vw-16px))] max-h-[min(52vh,32rem)] overflow-auto overscroll-contain">
    {open && <ToolList groups={groups} onClose={onClose} />}
  </Popover>
}

function ToolList({ groups, onClose }: { groups: AddToolGroup[]; onClose(): void }) {
  const [query, setQuery] = useState('')
  const root = useRef<HTMLDivElement>(null)
  const visible = filterAddTools(groups, query)
  return <div ref={root} onKeyDown={event => {
    if (event.nativeEvent.isComposing || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) return
    const rows = Array.from(root.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])
    if (!rows.length) return
    event.preventDefault()
    const index = rows.indexOf(document.activeElement as HTMLButtonElement)
    const direction = event.key === 'ArrowDown' ? 1 : -1
    rows[index < 0 ? (direction > 0 ? 0 : rows.length - 1) : (index + direction + rows.length) % rows.length]?.focus()
  }}>
    <label className="sticky top-0 z-10 mx-1 mb-1 flex items-center gap-2 rounded-md bg-popover px-2 py-2 text-fg-muted">
      <Search size={15} aria-hidden className="shrink-0" />
      <input type="search" autoFocus aria-label={tr('composer.addTools.filter')}
        placeholder={tr('composer.addTools.filter')} value={query} onChange={event => setQuery(event.target.value)}
        className="min-w-0 flex-1 bg-transparent text-ui text-fg outline-none" />
    </label>
    {visible.map(group => <section key={group.id} aria-label={group.label}>
      <h3 className="px-3 pt-2 pb-1 text-label font-medium text-fg-muted">{group.label}</h3>
      {group.tools.map(({ id, label, detail, icon: Icon, hint, disabled, run }) => (
        <button key={id} type="button" disabled={disabled} data-menu-item
          onClick={() => { onClose(); run() }}
          className={cn('flex min-h-9 w-full items-center gap-2 rounded-md px-3 py-1.5 text-left text-ui text-fg',
            'hover:bg-hover focus-visible:bg-selected focus-visible:outline-none disabled:opacity-50')}>
          <Icon size={15} aria-hidden className="shrink-0 text-fg-muted" />
          <span className="min-w-0 flex-1">
            <span className="font-medium">{label}</span>
            {detail && <span className="ml-2 break-words text-meta text-fg-muted">{detail}</span>}
          </span>
          {hint && <span className="shrink-0 font-mono text-meta text-fg-faint">{hint}</span>}
        </button>
      ))}
    </section>)}
    {!visible.length && <p role="status" className="px-3 py-2 text-meta text-fg-muted">{tr('composer.addTools.empty')}</p>}
  </div>
}
