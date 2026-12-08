import { ChevronDown, ListTodo } from 'lucide-react'
import { useI18n } from '@/i18n/I18nProvider'
import { tr } from '../../../i18n/core'
import { useStatusFlash } from '@/ui/useStatusFlash'
import { PlanStepsCard, StepsRing } from './InlinePlan'
import type { Plan } from './progressData'

export function CodexTodoBar({ plan }: { plan: Plan | null }) {
  useI18n()
  const label = tr('session.live.ItemRows.toDo')
  const count = useStatusFlash(plan ? plan.done + '/' + plan.steps.length : '')
  if (!plan)
    return (
      <div data-codex-todo-bar className="flex min-w-0 items-center gap-2 px-2 py-1 text-meta text-fg-muted">
        <ListTodo size={14} />
        <span>{label}</span>
        <span className="text-fg-faint">{tr('session.todo.noCurrent')}</span>
      </div>
    )

  return (
    <details data-codex-todo-bar open className="group">
      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-md px-2 py-1 text-meta font-medium text-fg hover:bg-hover">
        <StepsRing done={plan.done} total={plan.steps.length} />
        <span>{label}</span>
        <span ref={count} className="text-fg-secondary tabular-nums" aria-live="polite">
          {plan.done}/{plan.steps.length}
        </span>
        <ChevronDown size={13} className="ml-auto text-fg-secondary group-open:rotate-180" />
      </summary>
      <PlanStepsCard steps={plan.steps} className="max-h-64 overflow-y-auto" />
    </details>
  )
}
