// 在输入框直接提示 Agnes 异常；折叠工具栏也保留。详情在「设置 › 子智能体」。
import { useEngineState } from '@/features/engine'
import { useSettings } from '@/features/settings/SettingsProvider'
import { agnesIssueText } from '@/features/settings/agnesStatus'
import { useI18n } from '@/i18n/I18nProvider'
import { tr } from '@/i18n/core'

export function AgnesChip({ sessionId }: { sessionId: string | null }) {
  useI18n()
  const settings = useSettings()
  const issue = useEngineState(s => (sessionId ? s.snapshots[sessionId]?.flags?.agnes?.issue : null) ?? null)
  if (!issue) return null
  return (
    <button
      type="button"
      data-agnes-chip={issue.kind}
      aria-label={agnesIssueText(issue)}
      title={tr('agnesStatus.chipTitle', { p0: agnesIssueText(issue) })}
      onClick={() => settings.openSettings('subagents')}
      className="press no-drag inline-flex h-6 shrink-0 items-center gap-1 rounded-full bg-warn/10 px-2 text-meta text-warn hover:bg-warn/20"
    >
      <span aria-hidden className="size-1.5 rounded-full bg-warn" />
      {tr(issue.kind === 'hooks' ? 'agnesStatus.hookChip' : 'agnesStatus.chip')}
    </button>
  )
}
