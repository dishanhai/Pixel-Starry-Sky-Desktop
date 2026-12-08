// 右栏「概况」：当前窗格那个会话的摘要和常用操作（规则 docs/ui/desktop-parity.md §3.1，样稿 docs/ui/session-overview-pill-mockup.html）
import { Fragment, type ComponentType } from 'react'
import { LayoutDashboard } from 'lucide-react'
import { cn } from '@/ui'
import { useI18n } from '@/i18n/I18nProvider'
import { tr, type TranslationKey } from '@/i18n/core'
import { useEngineState } from '@/features/engine'
import { usePaneState } from '@/features/panes/store'
import { focusedTab } from '@/features/panes/tree'
import { sessionTab } from '../connectors/ConnectorsPanel'
import { EmptyState, PanelCard } from '../PanelSurface'
import { setOverviewSlot } from '../overviewSlot'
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

export const FOLDABLE_IDS = OVERVIEW_SECTIONS.filter(module => !module.required).map(module => module.id)

/** 列表里的说明：和分组一样是一张卡片 */
const NOTE = 'rounded-2xl bg-ov-card px-3 py-2.5 text-meta text-fg-muted'

export function OverviewPanel({ active }: { active: boolean }) {
  useI18n()
  const tab = usePaneState(s => focusedTab(s.layout))
  const sessionId = sessionTab(tab)
  if (!sessionId)
    return (
      <div className="flex min-h-0 flex-1 p-3">
        <PanelCard>
          <EmptyState icon={LayoutDashboard} title={tr('connectors.noSession')} hint={tr('overview.noSessionHint')} />
        </PanelCard>
      </div>
    )
  // key：各分组里的状态（读到的服务、展开的行、要确认的压缩）都是这个会话的
  return <SessionOverview key={sessionId} sessionId={sessionId} active={active} />
}

function SessionOverview({ sessionId, active }: { sessionId: string; active: boolean }) {
  const prefs = useOverviewPrefs()
  const { hidden } = prefs
  const ordered = orderedOverview(OVERVIEW_SECTIONS, prefs)
  const mcp = useOverviewMcp(sessionId, active)
  // 用的是当前窗格已经持有的快照（SessionView 的 useSession），不用再 retain；也不用整个 snapshot，它每来一个字都变
  const fresh = useEngineState(s => active && s.snapshots[sessionId]?.items.length === 0)
  const shown = (id: string): boolean => !hidden.includes(id)
  const render = ({ id, Component }: (typeof OVERVIEW_SECTIONS)[number]) => (
    <Component key={id} sessionId={sessionId} active={active} mcp={mcp} />
  )
  return (
    <div data-overview data-inspector-density={prefs.density ?? 'standard'} className="flex min-h-0 flex-1 flex-col">
      {active && <SessionHead sessionId={sessionId} fresh={fresh} />}
      <div
        data-overview-list
        className={cn(
          'flex min-h-0 flex-1 flex-col overflow-y-auto pb-4 [scrollbar-width:thin] [&>*]:shrink-0',
          prefs.density === 'compact'
            ? 'gap-1 px-1.5 [&_[data-overview-head]]:min-h-7'
            : prefs.density === 'wide'
              ? 'gap-3 px-3.5 [&_[data-overview-head]]:min-h-9'
              : 'gap-2 px-2.5',
        )}
      >
        <AoskInspectorSource sessionId={sessionId} enabled={active && (shown('aosk') || shown('supervisor'))}>
        {ordered.map(section => {
          const { id } = section
          return (
            <Fragment key={id}>
              {/* 隐藏了进度也留着这个位置：概况开着时卡片仍然停靠过来，只是看不见。卡片的底色和圆角在这，停靠的进度卡片自己不画框 */}
              {id === 'progress' && (
                <div
                  ref={setOverviewSlot}
                  data-overview-section="progress"
                  className={shown(id) ? 'rounded-2xl bg-ov-card px-1.5 pt-1 pb-2.5 empty:hidden' : 'hidden'}
                />
              )}
              {(section.required || shown(id)) && render(section)}
            </Fragment>
          )
        })}
        </AoskInspectorSource>
        {fresh && <div className={NOTE}>{tr('overview.fresh')}</div>}
        {OVERVIEW_SECTIONS.every(s => s.required || hidden.includes(s.id)) && (
          <div className={NOTE}>{tr('overview.allHidden')}</div>
        )}
      </div>
    </div>
  )
}
