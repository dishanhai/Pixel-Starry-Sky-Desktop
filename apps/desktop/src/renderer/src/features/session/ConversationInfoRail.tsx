import { LayoutDashboard, X } from 'lucide-react'
import { useSessionRecord } from '@/features/panel/overview/overviewData'
import { activeMod, registerMod, type ModPrefs } from './mods/modRegistry'
import { useMods, updateMods } from './mods/useMods'
import { ModMenu, ModActions, nameOf } from './mods/ModControls'
import { isChatProject } from '@pixelsky/protocol'
import { useI18n } from '@/i18n/I18nProvider'
import { tr } from '@/i18n/core'
import { IconButton } from '@/ui'
import { useMotionPresence } from '@/ui/useMotionPresence'
import { SessionOverview } from '@/features/panel/overview/OverviewPanel'
import { OverviewMenuButton } from '@/features/panel/overview/OverviewMenuButton'
import { OverviewScope } from '@/features/panel/overview/overviewPrefs'

type RailProps = {
  sessionId: string
  projectId?: string
  open: boolean
  active: boolean
  progressSlot: (node: HTMLDivElement | null) => void
  onClose: () => void
}

export function ConversationInfoRail(props: RailProps) {
  const present = useMotionPresence(props.open)
  const record = useSessionRecord(props.sessionId, present)
  if (!present) return null
  return <VisibleRail {...props} codex={record?.engine === 'codex'} />
}

function VisibleRail({
  sessionId,
  projectId,
  open,
  active,
  progressSlot,
  onClose,
  codex,
}: RailProps & { codex: boolean }) {
  useI18n()
  const prefs = useMods()
  const mod = codex ? activeMod(prefs) : undefined
  return (
    <aside
      data-conversation-info
      data-motion-open={open || undefined}
      inert={!open || undefined}
      onKeyDown={event => {
        if (event.key !== 'Escape' || event.defaultPrevented) return
        event.stopPropagation()
        onClose()
      }}
      aria-label={tr('overview.conversationInfo')}
      className="flex min-h-0 w-[clamp(252px,33%,340px)] bg-app shrink-0 flex-col border-l border-line-layout @max-[760px]/conversation:max-h-[36%] @max-[760px]/conversation:w-full @max-[760px]/conversation:border-b @max-[760px]/conversation:border-l-0"
    >
      <OverviewScope.Provider value={{ project: isChatProject(projectId) ? undefined : projectId, session: sessionId }}>
        <div className="flex shrink-0 items-center gap-1 px-2 py-1">
          <LayoutDashboard size={15} className="shrink-0 text-fg-muted" aria-hidden />
          <span className="min-w-0 flex-1 truncate px-1 text-meta font-medium text-fg">
            {mod ? nameOf(mod) : tr('overview.conversationInfo')}
          </span>
          {codex && <ModMenu prefs={prefs} />}
          {!mod && <OverviewMenuButton />}
          <IconButton icon={X} label={tr('overview.closeConversationInfo')} size={28} iconSize={15} onClick={onClose} />
        </div>
        {mod && <ModActions sessionId={sessionId} ids={mod.actions} active={active} />}
        <SessionOverview sessionId={sessionId} active={active} progressSlot={open ? progressSlot : undefined} mod={mod}
          onDisclosure={expanded => updateMods((p: ModPrefs) => {
            const m = activeMod(p)
            return m && m.id === mod?.id ? registerMod(p, { ...m, expanded }) ?? p : p
          })} />
      </OverviewScope.Provider>
    </aside>
  )
}
