// 输入 @ 时弹出的项目文件列表（docs/ui/workbench-ux-3.md §2.6），样式和命令菜单（CommandMenu）一样
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { File, Folder } from 'lucide-react'
import { cn } from '@/ui'
import { tr } from '@/i18n/core'
import { keyRef, refKey } from '@/features/editor/target'
import type { FileEntry, WorkspaceRef } from '../../../../shared/types/workspace'
import { MENTION_LIMIT, rankEntries, splitQuery } from './mention'
import type { AddTool } from './ComposerAddMenu'

export type MentionRow = { kind: 'file'; file: FileEntry } | { kind: 'tools' | 'skills' | 'chats'; tool: AddTool }

/** 没写名字时列出那一层目录，写了名字按文件名找（和文件树筛选同一个）；去抖 150ms，旧的结果不覆盖新的 */
export function useMentionEntries(
  ref: WorkspaceRef | null,
  query: string | null,
): { entries: FileEntry[]; loading: boolean } {
  const [result, setResult] = useState<{ key: string; query: string; entries: FileEntry[] } | null>(null)
  const key = ref ? refKey(ref) : null
  useEffect(() => {
    const files = window.pixelsky?.files
    if (query === null || !key || !files) return
    const ref = keyRef(key)
    let cancelled = false
    const timer = window.setTimeout(async () => {
      const { dir, name } = splitQuery(query)
      let entries: FileEntry[] = []
      try {
        entries = name
          ? rankEntries((await files.search(ref, name)).entries, dir, name)
          : ((await files.listExisting(ref, dir))?.entries.slice(0, MENTION_LIMIT) ?? [])
      } catch {
        // 目录不存在、远端断开：当作没有匹配
      }
      if (!cancelled) setResult({ key, query, entries })
    }, 150)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [key, query])
  if (query === null || !key) return { entries: [], loading: false }
  const ready = result?.key === key && result.query === query
  return { entries: ready ? result.entries : [], loading: !ready }
}

export function MentionMenu({
  id,
  entries,
  loading,
  selected,
  onChoose,
}: {
  id: string
  entries: MentionRow[]
  loading: boolean
  selected: number
  onChoose: (index: number) => void
}) {
  const listRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const list = listRef.current
    const option = list?.querySelector<HTMLElement>(`[data-mention-index="${selected}"]`)
    if (!list || !option) return
    // 只移动候选列表，不连带对话或窗格
    const viewport = list.getBoundingClientRect(),
      row = option.getBoundingClientRect()
    if (row.top < viewport.top) list.scrollTop += row.top - viewport.top
    else if (row.bottom > viewport.bottom) list.scrollTop += row.bottom - viewport.bottom
  }, [entries, selected])

  return (
    <div className="absolute right-0 bottom-full left-0 z-30 mb-2 overflow-hidden rounded-lg border border-line-card bg-popover p-1 shadow-menu">
      <div
        ref={listRef}
        id={id}
        role="listbox"
        aria-label={tr('composer.mention.label')}
        aria-busy={loading}
        className="max-h-[min(48vh,24rem)] overflow-y-auto overscroll-contain"
      >
        {entries.length === 0 && (
          <div className="px-3 py-2 text-meta text-fg-muted">
            {loading ? tr('composer.mention.loading') : tr('composer.mention.empty')}
          </div>
        )}
        {entries.map((entry, index) => {
          const item = entry.kind === 'file'
            ? {
                id: entry.file.path,
                label: entry.file.name + (entry.file.kind === 'directory' ? '/' : ''),
                detail: entry.file.path.slice(0, entry.file.path.length - entry.file.name.length).replace(/\/$/, ''),
                icon: entry.file.kind === 'directory' ? Folder : File,
              }
            : entry.tool
          const Icon = item.icon
          return (
            <Fragment key={entry.kind + ':' + item.id}>
              {entries[index - 1]?.kind !== entry.kind && (
                <div role="presentation" className="px-3 pt-2 pb-1 text-label font-medium text-fg-muted">
                  {tr(`composer.mention.group.${entry.kind}`)}
                </div>
              )}
            <button
              type="button"
              role="option"
              tabIndex={-1}
              id={`${id}-${index}`}
              data-mention-index={index}
              aria-selected={index === selected}
              onMouseDown={event => event.preventDefault()}
              onClick={() => onChoose(index)}
              className={cn(
                'flex w-full min-w-0 items-center gap-2 rounded-md px-3 py-1.5 text-left text-list',
                index === selected ? 'bg-selected' : 'hover:bg-hover',
              )}
            >
              <Icon
                size={14}
                strokeWidth={1.5}
                aria-hidden
                className="shrink-0 text-fg-muted"
              />
              <span className="min-w-0 max-w-[60%] truncate font-medium" title={item.label}>
                {item.label}
              </span>
              {item.detail && <span className="min-w-0 truncate text-meta text-fg-muted" title={item.detail}>{item.detail}</span>}
            </button>
            </Fragment>
          )
        })}
      </div>
    </div>
  )
}
