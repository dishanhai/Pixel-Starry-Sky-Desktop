// 右栏「概况」：当前窗格那个会话的摘要和常用操作（规则 docs/ui/desktop-parity.md §3.1，样稿 docs/ui/session-overview-pill-mockup.html）
import { type ComponentType } from 'react'
import { Cpu, FolderGit2, ListChecks, ShieldCheck } from 'lucide-react'
import { cn } from '@/ui'
import { useI18n } from '@/i18n/I18nProvider'
import { tr, type TranslationKey } from '@/i18n/core'
import { useEngineState } from '@/features/engine'
import { AttentionSection } from './AttentionSection'
import { ChangesSection } from './ChangesSection'
import { ChecksSection } from './ChecksSection'
import { ContextSection } from './ContextSection'
import { EnvSection } from './EnvSection'
import {
  InspectorAgents,
  InspectorCheckpoints,
  InspectorPerformance,
  InspectorGoal,
  InspectorHooks,
  InspectorMemory,
  InspectorProcesses,
  InspectorRouting,
  InspectorTimeline,
  InspectorTransport,
  InspectorWorkflow,
} from './InspectorSections'
import { InspectorGit, InspectorQueueSection, InspectorTelemetry } from './InspectorWorkSections'
import { AoskInspectorSource, InspectorAosk, InspectorSupervisor } from './InspectorAosk'
import { LoadedSection } from './LoadedSection'
import { McpSection } from './McpSection'
import { OutputsSection } from './OutputsSection'
import { useOverviewMcp, type OverviewMcp } from './overviewData'
import { useOverviewPrefs } from './overviewPrefs'
import { PrSection } from './PrSection'
import { ProgressSection } from './ProgressSection'
import { orderedOverview } from './overviewModel'
import { SessionHead } from './SessionHead'
import { TasksSection } from './TasksSection'
import { UsageSection } from './UsageSection'
import { ModDisclosure, OverviewGroupContent, Section } from './Section'
import { RequestMonitor } from '@/features/session/mods/RequestMonitor'
import { toggle, type Mod, type Slot } from '@/features/session/mods/modRegistry'

export interface SectionProps {
  sessionId: string
  /** 面板看得见：看不见时什么都不订阅 */
  active: boolean
  mcp: OverviewMcp
}

/** 从上到下的顺序，显示设置菜单也按它列。加一块就是加一行；没数据时组件自己返回 null */
export const OVERVIEW_SECTIONS: readonly {
  id: string
  title: TranslationKey
  required?: boolean
  Component: ComponentType<SectionProps>
}[] = [
  { id: 'attention', title: 'overview.attention', Component: AttentionSection, required: true },
  { id: 'env', title: 'workspace.sandbox', Component: EnvSection },
  { id: 'goal', title: 'overview.inspectorGoal', Component: InspectorGoal },
  { id: 'progress', title: 'session.progress.title', Component: ProgressSection },
  { id: 'routing', title: 'overview.inspectorRouting', Component: InspectorRouting },
  { id: 'agents', title: 'overview.inspectorAgents', Component: InspectorAgents },
  { id: 'context', title: 'overview.ctxBackground', Component: ContextSection },
  { id: 'mcp', title: 'overview.connectors', Component: McpSection },
  { id: 'outputs', title: 'overview.outputs', Component: OutputsSection },
  { id: 'changes', title: 'overview.changes', Component: ChangesSection },
  { id: 'usage', title: 'overview.inspectorUsage', Component: UsageSection },
  { id: 'loaded', title: 'overview.loaded', Component: LoadedSection },
  { id: 'transport', title: 'overview.inspectorTransport', Component: InspectorTransport },
  { id: 'hooks', title: 'overview.inspectorHooks', Component: InspectorHooks },
  { id: 'workflow', title: 'overview.inspectorWorkflow', Component: InspectorWorkflow },
  { id: 'aosk', title: 'overview.aosk.orchestration', Component: InspectorAosk },
  { id: 'supervisor', title: 'overview.aosk.supervisor', Component: InspectorSupervisor },
  { id: 'memory', title: 'overview.inspectorMemory', Component: InspectorMemory },
  { id: 'processes', title: 'overview.inspectorProcesses', Component: InspectorProcesses },
  { id: 'checkpoints', title: 'overview.inspectorCheckpoints', Component: InspectorCheckpoints },
  { id: 'performance', title: 'overview.inspectorPerformance', Component: InspectorPerformance },
  { id: 'timeline', title: 'overview.inspectorTimeline', Component: InspectorTimeline },
  { id: 'queue', title: 'overview.workQueue', Component: InspectorQueueSection },
  { id: 'git', title: 'overview.workGit', Component: InspectorGit },
  { id: 'telemetry', title: 'overview.workTelemetry', Component: InspectorTelemetry },
  { id: 'checks', title: 'overview.workChecks', Component: ChecksSection },
  { id: 'pr', title: 'overview.pr', Component: PrSection },
  { id: 'tasks', title: 'engine.labels.backgroundTask', Component: TasksSection },
]

const GROUPS = [
  { id: 'task-control', title: 'overview.group.task', icon: ListChecks, sections: ['goal', 'progress', 'aosk', 'workflow', 'queue', 'tasks'] },
  { id: 'model-execution', title: 'overview.group.execution', icon: Cpu, sections: ['env', 'routing', 'agents', 'context', 'usage'] },
  { id: 'supervision-communication', title: 'overview.group.supervision', icon: ShieldCheck, sections: ['supervisor', 'transport', 'hooks', 'timeline'] },
  { id: 'engineering-resources', title: 'overview.group.engineering', icon: FolderGit2,
    sections: ['changes', 'checks', 'git', 'pr', 'checkpoints', 'outputs', 'mcp', 'loaded', 'memory', 'processes', 'performance', 'telemetry'] },
] as const

export const FOLDABLE_IDS = [...GROUPS.map(group => group.id), ...OVERVIEW_SECTIONS.filter(module => !module.required).map(module => module.id)]

/** 列表里的说明：和分组一样是一张卡片 */
const NOTE = 'rounded-2xl bg-ov-card px-3 py-2.5 text-meta text-fg-muted'

export function SessionOverview({
  sessionId,
  active,
  progressSlot,
  mod,
  onDisclosure,
}: {
  sessionId: string
  active: boolean
  progressSlot?: (node: HTMLDivElement | null) => void
  mod?: Mod
  onDisclosure?: (expanded: Slot[]) => void
}) {
  useI18n()
  const prefs = useOverviewPrefs()
  const { hidden } = prefs
  const ordered = orderedOverview(OVERVIEW_SECTIONS, prefs)
  const mcp = useOverviewMcp(sessionId, active)
  // 用的是当前窗格已经持有的快照（SessionView 的 useSession），不用再 retain；也不用整个 snapshot，它每来一个字都变
  const fresh = useEngineState(s => active && s.snapshots[sessionId]?.items.length === 0)
  const shown = (id: string): boolean => mod ? mod.slots.includes(id as Slot) : !hidden.includes(id)
  const density = mod?.density ?? prefs.density ?? 'standard'
  const render = ({ id, Component }: (typeof OVERVIEW_SECTIONS)[number]) => (
    <Component key={id} sessionId={sessionId} active={active} mcp={mcp} />
  )
  return (
    <div data-overview data-inspector-density={density} data-mod-layout={mod?.id} className="flex min-h-0 flex-1 flex-col">
      {active && <SessionHead sessionId={sessionId} fresh={fresh} />}
      <div
        data-overview-list
        className={cn(
          'flex min-h-0 flex-1 flex-col overflow-y-auto pb-4 [scrollbar-width:thin] [&>*]:shrink-0',
          density === 'compact'
            ? 'gap-1 px-1.5 [&_[data-overview-head]]:min-h-7'
            : density === 'wide'
              ? 'gap-3 px-3.5 [&_[data-overview-head]]:min-h-9'
              : 'gap-2 px-2.5',
        )}
      >
        <AoskInspectorSource sessionId={sessionId} enabled={active && (shown('aosk') || shown('supervisor'))}>
          <div ref={shown('progress') ? progressSlot : undefined} data-overview-section="progress"
            className={shown('progress') ? 'rounded-2xl bg-ov-card px-1.5 pt-1 pb-2.5 empty:hidden' : 'hidden'} />
          <AttentionSection sessionId={sessionId} active={active} mcp={mcp} />
          {mod ? <ModDisclosure.Provider value={{ expanded: mod.expanded, toggle(id) {
            if (mod.slots.includes(id as Slot)) onDisclosure?.(toggle(mod.expanded, id as Slot))
          } }}>
            {mod.slots.map(id => {
              if (id === 'requests') return active ? <RequestMonitor key={sessionId + ':requests'} sessionId={sessionId} /> : null
              const native = OVERVIEW_SECTIONS.find(section => section.id === id)
              return native ? render(native) : null
            })}
          </ModDisclosure.Provider> : GROUPS.map(group => {
            const sections = ordered.filter(section => group.sections.some(id => id === section.id) && shown(section.id))
            if (!sections.length) return null
            return (
              <Section key={group.id} id={group.id} title={tr(group.title)} icon={group.icon}>
                <OverviewGroupContent.Provider value>{sections.map(render)}</OverviewGroupContent.Provider>
              </Section>
            )
          })}
        </AoskInspectorSource>
        {fresh && <div className={NOTE}>{tr('overview.fresh')}</div>}
        {(!mod ? OVERVIEW_SECTIONS.every(s => s.required || hidden.includes(s.id)) : !mod.slots.length) && (
          <div className={NOTE}>{tr('overview.allHidden')}</div>
        )}
      </div>
    </div>
  )
}
