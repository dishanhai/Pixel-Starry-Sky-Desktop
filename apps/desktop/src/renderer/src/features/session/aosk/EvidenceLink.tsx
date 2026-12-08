import { tr } from '@/i18n/core'
import type { Report } from './record'
import type { Task } from '../../../../../shared/aosk'

export function EvidenceLink({
  id,
  label,
  goal,
  reports,
  task,
  reveal,
}: {
  id: string
  label?: string
  goal: string
  reports: Report[]
  task: Task | null
  reveal: (id: string) => void
}) {
  if (id === 'goal')
    return (
      <details className="inline-block max-w-full align-top text-meta">
        <summary className="cursor-pointer text-accent-fg">{tr('aosk.goal')}</summary>
        <p className="whitespace-pre-wrap">{goal}</p>
      </details>
    )
  const parsed = /^report:([\w-]+):(\d+)$/.exec(id)
  if (parsed) {
    const report = reports.find(r => r.id === parsed[1])
    const entry = report?.entries[Number(parsed[2])]
    return (
      <details className="text-meta">
        <summary className="cursor-pointer text-accent-fg">{report ? tr(`aoskRoute.${report.role}`) : id}</summary>
        <p>{entry?.text ?? tr('aosk.unavailable')}</p>
        {entry?.evidenceIds.map(ref =>
          ref === 'goal' ? (
            <p key={ref}>{report?.goal}</p>
          ) : ref.startsWith('history:') ? (
            <p key={ref}>{task?.spec.facts?.find(f => f.ref === ref)?.text ?? ref}</p>
          ) : (
            <button key={ref} type="button" className="mx-1 text-accent-fg" onClick={() => reveal(ref)}>
              {ref}
            </button>
          ),
        )}
      </details>
    )
  }
  if (id.startsWith('history:'))
    return (
      <details className="text-meta">
        <summary className="cursor-pointer text-accent-fg">{id}</summary>
        {task?.spec.facts?.find(f => f.ref === id)?.text ?? tr('aosk.unavailable')}
      </details>
    )
  if (id.startsWith('aosk-plan-')) {
    const plan = task?.plans.find(p => 'aosk-plan-' + p.revision === id)
    return (
      <details className="text-meta">
        <summary>
          {tr('aosk.history')} · {plan?.revision ?? id}
        </summary>
        <p>{plan?.goal ?? tr('aosk.unavailable')}</p>
        {plan?.stages.map(s => (
          <p key={s.id}>
            {s.title} · {s.acceptance.join(' · ')}
          </p>
        ))}
      </details>
    )
  }
  return (
    <button
      type="button"
      className="max-w-full truncate rounded-md px-1.5 py-1 text-meta text-accent-fg hover:bg-hover"
      title={id}
      onClick={() => reveal(id)}
    >
      {label ?? id}
    </button>
  )
}
