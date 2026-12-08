import { useState, type ReactNode } from 'react'
import { Brain, X } from 'lucide-react'
import type { Item } from '@pixelsky/protocol'
import { useI18n } from '@/i18n/I18nProvider'
import { Popover } from '@/ui'

type Citation = NonNullable<Extract<Item, { kind: 'assistant' }>['memoryCitations']>[number]
type MemoryCall = Extract<Item, { kind: 'tool' }> & { memoryAction: 'read' | 'write' }

export function trackedMemoryCalls(items: readonly Item[]): MemoryCall[] {
  return items.filter((item): item is MemoryCall =>
    item.kind === 'tool' && (item.memoryAction === 'read' || item.memoryAction === 'write'),
  )
}

function ReceiptPopover({ label, title, children }: { label: string; title: string; children: ReactNode }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  return (
    <span className="relative my-1 inline-flex max-w-full">
      <button type="button" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(value => !value)}
        className="inline-flex items-center gap-1.5 rounded-md border border-line-subtle px-2 py-1 text-meta text-fg-muted hover:bg-hover hover:text-fg">
        <Brain aria-hidden size={14} />{label}
      </button>
      <Popover open={open} onClose={() => setOpen(false)} side="top" align="start" offset={6}
        role="dialog" aria-label={title} className="w-[min(30rem,calc(100vw-16px))] overflow-auto overscroll-contain">
        <div className="flex items-center justify-between gap-2 px-3 pt-2 pb-1">
          <h3 className="font-semibold text-fg">{title}</h3>
          <button type="button" aria-label={t('session.memory.close')} onClick={() => setOpen(false)}
            className="rounded-md p-1 text-fg-muted hover:bg-hover"><X aria-hidden size={15} /></button>
        </div>
        {children}
      </Popover>
    </span>
  )
}

export function MemoryCitations({ entries }: { entries?: readonly Citation[] }) {
  const { t } = useI18n()
  if (!entries?.length) return null
  return (
    <ReceiptPopover label={t('session.memory.citationsCount', { n: entries.length })} title={t('session.memory.citations')}>
      <ul className="grid gap-2 px-3 py-2 text-meta">
        {entries.map((entry, index) => {
          const name = entry.path.split(/[\\/]/).filter(Boolean).at(-1)
          const lines = entry.lineStart > 0
            ? (entry.lineEnd > entry.lineStart ? entry.lineStart + '–' + entry.lineEnd : String(entry.lineStart))
            : ''
          return (
            <li key={index} className="break-words border-l border-accent-line pl-2">
              {entry.note && <span className="block whitespace-pre-wrap text-fg">{entry.note}</span>}
              {name && <span className="block text-fg-muted">{name}{lines ? ':' + lines : ''}</span>}
            </li>
          )
        })}
      </ul>
    </ReceiptPopover>
  )
}

export function MemoryCalls({ items }: { items: readonly Item[] }) {
  const { t } = useI18n()
  const calls = trackedMemoryCalls(items)
  if (!calls.length) return null
  return (
    <ReceiptPopover label={t('session.memory.callsCount', { n: calls.length })} title={t('session.memory.calls')}>
      <ul className="grid gap-2 px-3 py-2 text-meta">
        {calls.map(call => (
          <li key={call.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="font-medium text-fg">{t(call.memoryAction === 'read' ? 'session.memory.read' : 'session.memory.write')}</span>
            <span className="min-w-0 break-all text-fg-muted">{call.name}</span>
            <span className="text-fg-muted">{t(`session.memory.status.${call.status}`)}</span>
          </li>
        ))}
      </ul>
    </ReceiptPopover>
  )
}
