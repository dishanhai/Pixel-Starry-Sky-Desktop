import { Fragment, useLayoutEffect, useRef } from 'react'
import {
  Archive, AudioLines, BookOpen, Boxes, CircleGauge, FileText, GitBranch,
  History, ListChecks, MessageSquare, MessageSquarePlus, Mic, Pencil, Pin,
  Plug, Scan, SquareSlash, Target, Volume2, Zap, type LucideIcon,
} from 'lucide-react'
import { cn } from '@/ui'
import { useI18n } from '@/i18n/I18nProvider'
import { commandDescription } from '@/i18n/commandDescriptions'
import { tr } from '@/i18n/core'
import { usePluginText } from '@/features/settings/plugins/text'
import type { ComposerCommand } from './commandOrder'

const COMMAND_ICON: Record<string, LucideIcon> = {
  compact: Scan, goal: Target, resume: History, new: MessageSquarePlus, fork: GitBranch,
  side: MessageSquare, archive: Archive, rename: Pencil, pin: Pin, model: Boxes,
  effort: AudioLines, fast: Zap, plan: ListChecks, status: CircleGauge, mcp: Plug,
  feedback: MessageSquare, voice: Mic, read: Volume2, study: BookOpen,
}

function section(command: ComposerCommand) {
  if (command.invocation === 'prompt') return 'prompt'
  if (command.invocation === 'app') return command.group ?? 'chat'
  if (command.invocation === 'skill') return 'skill'
  return command.source === 'engine' ? 'native' : 'configured'
}

export function CommandMenu({ id, commands, selected, onChoose, onSettings }: {
  id: string
  commands: ComposerCommand[]
  selected: number
  onChoose(index: number): void
  onSettings(): void
}) {
  const { locale } = useI18n()
  const text = usePluginText()
  const listRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const list = listRef.current
    const option = list?.querySelector<HTMLElement>(`[data-command-index="${selected}"]`)
    if (!list || !option) return
    const reveal = (): void => {
      const viewport = list.getBoundingClientRect(), row = option.getBoundingClientRect()
      if (row.top < viewport.top) list.scrollTop += row.top - viewport.top
      else if (row.bottom > viewport.bottom) list.scrollTop += row.bottom - viewport.bottom
    }
    reveal()
    const observer = new ResizeObserver(reveal)
    observer.observe(list)
    observer.observe(option)
    return () => observer.disconnect()
  }, [commands, selected, locale])

  return (
    <div className="absolute right-0 bottom-full left-0 z-30 mb-2 overflow-hidden rounded-lg border border-line-card bg-popover p-1 shadow-menu">
      <div ref={listRef} id={id} role="listbox" aria-label={tr('appCommand.menuLabel')}
        className="max-h-[min(48vh,24rem)] overflow-y-auto overscroll-contain">
        {!commands.length && <div className="px-3 py-2 text-meta text-fg-muted">{tr('commands.menuEmpty')}</div>}
        {commands.map((command, index) => {
          const group = section(command)
          const Icon = command.invocation === 'prompt' ? FileText : command.invocation === 'skill' ? Boxes
            : (Object.hasOwn(COMMAND_ICON, command.name) ? COMMAND_ICON[command.name] : SquareSlash)
          const label = command.invocation === 'prompt' ? command.prompt.title
            : (command.invocation === 'skill' ? '$' : '/') + command.name
          const description = command.invocation === 'prompt' ? command.prompt.description
            : command.invocation === 'app' ? command.description : commandDescription(command, locale)
          const badge = command.invocation === 'prompt' ? tr('prompts.chip')
            : command.invocation === 'app' ? tr('resume.chip') : undefined
          return (
            <Fragment key={`${command.invocation}:${command.name}`}>
              {(!index || section(commands[index - 1]) !== group) &&
                <div role="presentation" className="px-3 pt-2 pb-1 text-label font-medium text-fg-muted">
                  {tr(`appCommand.group.${group}`)}
                </div>}
              <button type="button" role="option" tabIndex={-1} id={`${id}-${index}`}
                data-command-index={index} data-app-command={command.invocation === 'app' ? command.name : undefined}
                aria-selected={index === selected}
                onMouseDown={event => event.preventDefault()} onClick={() => onChoose(index)}
                className={cn('flex w-full min-w-0 items-start gap-2 rounded-md px-3 py-2 text-left text-list',
                  index === selected ? 'bg-selected' : 'hover:bg-hover')}>
                <Icon size={16} strokeWidth={1.6} aria-hidden className="mt-0.5 shrink-0 text-fg-muted" />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="truncate font-medium">{label}</span>
                    {badge && <span className="shrink-0 rounded bg-hover px-1.5 text-meta text-fg-muted">{badge}</span>}
                  </span>
                  {description && <span title={description} className="truncate text-meta text-fg-muted">{description}</span>}
                </span>
              </button>
            </Fragment>
          )
        })}
      </div>
      <button type="button" onMouseDown={event => event.preventDefault()} onClick={onSettings}
        className="w-full rounded-md px-3 py-2 text-left text-meta text-accent-fg hover:bg-hover">
        {text('打开插件配置')}
      </button>
    </div>
  )
}
