import { memo, useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { displayChangePath } from '@/features/coding/ai/turnChangesModel'
import { useChangeWorkspace } from './useChangeWorkspace'
import { ChevronDown, ChevronRight, ScanEye, ShieldCheck } from 'lucide-react'
import type { Item } from '@pixelsky/protocol'
import { useI18n } from '@/i18n/I18nProvider'
import { tr } from '../../i18n/core'
import { Button, DiffStat, cn } from '@/ui'
import type { ChangedFile } from '@/data'
import { useAppMode } from '@/features/coding/mode'
import { reviewTurn, reviewTurnFile } from '@/features/panel/artifacts/focus'
import { BouncingDiffStat } from './BouncingDiffStat'
import { CHANGE_REVIEW_EVENT, changeReviewSelection } from './aosk/changeReview'
import { useMotionPresence } from '@/ui/useMotionPresence'
import { latestFile, runningChanges, runningFileSource, type RunningChanges } from './runningChanges'

/** 正在跑的这一轮已经改完的文件；代码模式没有：左边已经有「AI 这一轮改的」 */
export function useRunningChanges(items: readonly Item[], running: boolean, root?: string): RunningChanges | null {
  const code = useAppMode() === 'code'
  const last = useRef<RunningChanges | null>(null)
  return useMemo(
    () => (last.current = running && !code ? runningChanges(items, last.current, root) : null),
    [items, running, code, root],
  )
}

/**
 * 对话末尾的进度行：左边是在做什么（LiveStatusLine），最右边是这一轮已经改完的文件「N 个文件 +A −B ›」
 * （docs/ui/changes-bar.md）。点一下在下面展开列表；这一轮结束就收起，由对话里的改动卡片接着显示。
 * 对话往上滚时贴在对话底部（样式在 conversation.css 的 [data-live-row]）。
 */
export function RunningChangesRow({
  changes,
  sessionId,
  onExpand,
  jump,
  children,
}: {
  changes: RunningChanges | null
  sessionId: string
  /** 展开前调用：贴着底时要接着跟到底 */
  onExpand: () => void
  /** 「回到最新」：浮在这一行上面 */
  jump: ReactNode
  /** 在做什么；等你批准、压缩时没有，只剩改动 */
  children: ReactNode
}) {
  // 展开的是哪一轮：新的一轮从收起开始（一轮结束整行卸载）
  const [openTurn, setOpenTurn] = useState<string | null>(null)
  const listId = useId()
  const turn = changes?.userItemId ?? 'start'
  const open = !!changes && openTurn === turn
  const listVisible = useMotionPresence(open)
  const trigger = useRef<HTMLButtonElement>(null)
  return (
    <div data-live-row className="conversation-message">
      {jump && (
        // 点它不算在对话里操作（INTERACT_MS），和不在这一行里时一样
        <div className="absolute inset-x-0 bottom-full" onPointerDown={e => e.stopPropagation()}>
          {jump}
        </div>
      )}
      <div data-live-row-body className="flex flex-col gap-1">
        <div className="flex min-w-0 items-center gap-2">
          {children}
          {changes && (
            <Toggle
              changes={changes}
              open={open}
              listId={listId}
              trigger={trigger}
              onToggle={() => {
                if (!open) onExpand()
                setOpenTurn(open ? null : turn)
              }}
            />
          )}
        </div>
        {changes && listVisible && (
          <div
            className="disclosure"
            data-running-changes-disclosure
            data-open={open || undefined}
            inert={!open || undefined}
            onKeyDown={event => {
              if (event.key !== 'Escape') return
              event.stopPropagation()
              setOpenTurn(null)
              trigger.current?.focus()
            }}
          >
            <div>
              <FileList id={listId} sessionId={sessionId} changes={changes} />
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

/** Codex's original above-composer control. Keep the current turn diff and per-file review routing. */
export function CodexChangesPill({ changes, sessionId }: { changes: RunningChanges; sessionId: string }) {
  useI18n()
  const listId = useId()
  const { files, added, removed } = changes.data
  const [open, setOpen] = useState(false)
  const closeReview = useCallback(() => setOpen(false), [])
  const popupVisible = useMotionPresence(open)
  const container = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const dismiss = (event: PointerEvent): void => {
      if (event.target instanceof Node && !container.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [open])
  return (
    <div
      ref={container}
      className="group relative z-10 mb-1 shrink-0"
      data-conversation-changes
      onKeyDown={event => {
        if (event.key !== 'Escape' || !open) return
        event.stopPropagation()
        setOpen(false)
        trigger.current?.focus()
      }}
    >
      <button
        type="button"
        ref={trigger}
        data-running-changes
        aria-expanded={open}
        aria-controls={popupVisible ? listId : undefined}
        onClick={() => setOpen(value => !value)}
        className="press mx-auto flex w-fit max-w-full items-center gap-2 rounded-full border border-line bg-surface px-3 py-1.5 text-meta outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-accent"
      >
        {tr('session.runningChanges.files', { n: files.length })}
        <BouncingDiffStat added={added} removed={removed} />
        <ChevronDown aria-hidden className="disclosure-chevron size-3.5 shrink-0" data-open={open || undefined} />
      </button>
      {popupVisible && (
        <div
          data-change-pill-popover
          data-motion-open={open || undefined}
          inert={!open || undefined}
          className="absolute bottom-full left-1/2 mb-2 w-[calc(100%-2rem)] max-w-[30rem] -translate-x-1/2 overflow-y-auto overscroll-contain rounded-xl border border-line-card bg-popover p-2 shadow-menu"
        >
          <FileList id={listId} sessionId={sessionId} changes={changes} onReview={closeReview} />
        </div>
      )}
    </div>
  )
}

function Toggle({
  changes: { data },
  open,
  listId,
  trigger,
  onToggle,
}: {
  changes: RunningChanges
  open: boolean
  listId: string
  trigger: RefObject<HTMLButtonElement | null>
  onToggle: () => void
}) {
  useI18n()
  const n = data.files.length
  return (
    <button
      type="button"
      ref={trigger}
      data-running-changes
      aria-expanded={open}
      aria-controls={open ? listId : undefined}
      aria-label={`${tr('session.runningChanges.title', { n })} +${data.added} −${data.removed}`}
      title={tr('session.runningChanges.title', { n })}
      onClick={onToggle}
      className={cn(
        'press ml-auto inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md bg-subtle pr-1 pl-2 text-meta text-fg-secondary hover:bg-hover hover:text-fg',
        open && 'bg-hover text-fg',
      )}
    >
      {/* 很窄的分屏里只留增删数 */}
      <span className="@max-[26rem]/conversation:hidden">{tr('session.runningChanges.files', { n })}</span>
      <BouncingDiffStat added={data.added} removed={data.removed} />
      <ChevronRight
        size={14}
        strokeWidth={1.5}
        className="disclosure-chevron shrink-0 text-fg-muted"
        data-open={open || undefined}
      />
    </button>
  )
}

const FileList = memo(function FileList({ id, sessionId, changes, onReview }: {
  id: string
  sessionId: string
  changes: RunningChanges
  /** The Codex pill closes when review takes focus. The live bar keeps its disclosure state. */
  onReview?: () => void
}) {
  useI18n()
  const { data, userItemId } = changes
  const root = useChangeWorkspace({ sessionId })
  const native = !!onReview
  const groups = data.groups ?? [{ key: 'main', label: null, ...data }]
  const latest = native ? null : latestFile(changes)
  return (
    <div id={id} data-running-changes-list className={native ? undefined : 'ml-3.5 border-l-2 border-line-subtle pl-1.5'}>
      <div data-change-actions className="mb-1 flex flex-wrap items-center gap-1 border-b border-line-subtle pb-1">
        <Button variant="primary" icon={ScanEye} className="h-auto min-h-7 whitespace-normal px-2 py-1 text-meta"
          onClick={() => {
            reviewTurn(sessionId, userItemId)
            onReview?.()
          }}>
          {tr('session.ChangedFilesCard.review')}
        </Button>
        <Button variant="outline" icon={ShieldCheck} className="h-auto min-h-7 whitespace-normal px-2 py-1 text-meta"
          onClick={() => {
            window.dispatchEvent(new CustomEvent(CHANGE_REVIEW_EVENT, {
              detail: { sessionId, selection: changeReviewSelection(changes) },
            }))
            onReview?.()
          }}>
          {tr('aosk.changeReview')}
        </Button>
      </div>
      {/* 自己滚，滚到头接着滚对话；最多占对话区（conversation-body）的四成，贴底时不把对话全盖住 */}
      <div className="max-h-[min(40cqh,18rem)] overflow-y-auto">
        {groups.map(group => (
          <section key={group.key} className="not-first:mt-1">
            {(group.label || group.key === 'mixed' || groups.length > 1) && (
              <h3 className="flex items-center gap-2 px-2 pt-1 pb-0.5 text-label font-semibold text-fg-muted">
                <span className="min-w-0 flex-1 truncate">{group.key === 'mixed' ? tr('session.runningChanges.mixed') : group.label ? tr('session.runningChanges.agent', { name: group.label }) : tr('session.runningChanges.main')}</span>
                <DiffStat added={group.added} removed={group.removed} className="font-normal" />
              </h3>
            )}
            <ul>
              {group.files.map(f => (
                <li key={f.dir + f.name}>
                  <FileRow
                    file={f}
                    path={native && /^(?:\.\.[/\\])+/.test(f.dir) ? f.name : displayChangePath(root, f.dir + f.name)}
                    filenameFirst={native}
                    source={group.key === 'mixed' ? runningFileSource(changes, f.dir + f.name) : undefined}
                    hot={latest === `${group.key}:${f.dir}${f.name}`}
                    onOpen={() => {
                      reviewTurnFile(sessionId, userItemId, f.dir + f.name)
                      onReview?.()
                    }}
                  />
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  )
})

/** 一个文件一行；hot：刚改完的那个 */
function FileRow({ file, path, filenameFirst, source, hot, onOpen }: {
  file: ChangedFile
  path: string
  filenameFirst: boolean
  source?: { main: boolean; agents: string[] }
  hot: boolean
  onOpen: () => void
}) {
  const authors = source ? [...(source.main ? [tr('session.runningChanges.main')] : []), ...source.agents].join(' + ') : ''
  const dir = path.slice(0, Math.max(0, path.lastIndexOf('/')))
  return (
    <button
      type="button"
      title={authors ? path + ' · ' + authors : path}
      onClick={onOpen}
      className={cn(
        'flex h-7 w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-meta text-fg hover:bg-hover',
        hot && 'bg-accent-soft/60',
      )}
    >
      <span
        aria-label={tr(file.created ? 'session.runningChanges.added' : 'session.runningChanges.modified')}
        className={cn('w-3 shrink-0 text-center font-mono font-semibold', file.created ? 'text-success' : 'text-warn')}
      >
        {file.created ? 'A' : 'M'}
      </span>
      {filenameFirst ? (
        <span className="flex min-w-0 flex-1 items-baseline gap-2">
          <span className="min-w-0 max-w-full shrink-0 truncate">{file.name}</span>
          {dir && dir !== '…' && <span className="min-w-0 truncate text-fg-muted">{dir}</span>}
        </span>
      ) : (
        <span className="min-w-0 flex-1 truncate">{path}</span>
      )}
      {authors && <span className="max-w-[40%] shrink-0 truncate text-label text-fg-muted">{authors}</span>}
      <DiffStat added={file.added} removed={file.removed} className="shrink-0" />
    </button>
  )
}
