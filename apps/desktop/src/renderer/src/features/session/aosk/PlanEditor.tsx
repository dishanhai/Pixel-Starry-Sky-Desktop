import { useState } from 'react'
import { tr } from '@/i18n/core'
import { skippable } from '../../../../../shared/aosk/editPlan'
import {
  planCandidates,
  type Task,
  type Command,
  type EditPlan,
  type Strategy,
  type TaskSpecification,
  type Preference,
} from '../../../../../shared/aosk'

type Label =
  | 'skip'
  | 'title'
  | 'action'
  | 'stage'
  | 'insert'
  | 'split'
  | 'merge'
  | 'configure'
  | 'alternate'
  | 'after'
  | 'independent'
  | 'text'
  | 'lines'
  | 'priority'
  | 'resources'
  | 'apply'
  | 'direct'
  | 'phased'
  | 'reviewed'
  | 'candidates'
  | 'turns'
  | 'preference'
  | 'balanced'
  | 'quality'
  | 'economy'
  | 'inputEstimate'
  | 'pressure'
  | 'auto'
  | 'facts'
  | 'inferred'
  | 'user'
const l = (key: Label) => tr(`aoskPlan.${key}`)

export function PlanChoices({
  spec,
  budget,
  preference,
  onPreference,
  strategy,
  onStrategy,
}: {
  spec: TaskSpecification
  budget: number | null
  preference: Preference
  onPreference: (v: Preference) => void
  strategy?: Strategy
  onStrategy: (v: Strategy | undefined) => void
}) {
  const candidates = planCandidates(spec, budget, preference)
  const selected = candidates.find(c => c.strategy === strategy) ?? candidates[0]
  return (
    <fieldset className="grid gap-1 text-meta">
      <legend>{l('candidates')}</legend>
      <label>
        {l('preference')}{' '}
        <select value={preference} onChange={e => onPreference(e.target.value as Preference)}>
          {(['balanced', 'economy', 'quality'] as const).map(p => (
            <option key={p} value={p}>
              {l(p)}
            </option>
          ))}
        </select>
      </label>
      <label>
        {l('candidates')}{' '}
        <select
          value={strategy ?? ''}
          onChange={e => onStrategy((e.target.value || undefined) as Strategy | undefined)}
        >
          <option value="">
            {l('auto')} · {l(candidates[0].strategy)}
          </option>
          {candidates.map(c => (
            <option key={c.strategy} value={c.strategy}>
              {l(c.strategy)} · {c.score}/100
            </option>
          ))}
        </select>
      </label>
      <span>
        {l('turns')} {selected.plannedTurns} · {l('inputEstimate')} {selected.estimatedInput.join('–')}
        {selected.budgetPressure ? ' · ' + l('pressure') : ''}
      </span>
    </fieldset>
  )
}

export function PlanEditor({ task, onCommand }: { task: Task; onCommand: (command: Command) => void }) {
  const [op, setOp] = useState<Exclude<EditPlan['op'], 'execution'>>('insert')
  const [target, setTarget] = useState('')
  const [draft, setDraft] = useState('')
  const [priority, setPriority] = useState(0)
  if (task.state === 'completed' || task.state === 'cancelled') return null
  const editable = task.stages.filter((s, index) => {
    if (op === 'insert') return true
    if (op === 'alternate') return s.state === 'failed'
    if (op === 'skip') return task.stages.length > 1 && skippable(s)
    if (s.state !== 'pending' || s.attempt) return false
    const next = task.stages[index + 1]
    return (
      op !== 'merge' ||
      (next?.state === 'pending' &&
        !next.attempt &&
        next.dependsOn.length === 1 &&
        next.dependsOn[0] === s.id &&
        !task.stages.some(p => p !== next && p.dependsOn.includes(s.id)))
    )
  })
  const selected = editable.find(s => s.id === target) ?? (op === 'insert' ? undefined : editable[0])
  const lines = draft
    .split(/\r?\n/)
    .map(s => s.trim())
    .filter(Boolean)
  function edit(): EditPlan | null {
    if (op === 'insert') return draft.trim() ? { op, title: draft, after: selected?.id ?? null } : null
    if (!selected) return null
    const stageId = selected.id
    switch (op) {
      case 'skip':
        return { op, stageId }
      case 'alternate':
        return draft.trim() ? { op, stageId, instruction: draft } : null
      case 'split':
        return lines.length >= 2 && lines.length <= 32 ? { op, stageId, titles: lines } : null
      case 'merge':
        return { op, stageId, nextId: task.stages[task.stages.indexOf(selected) + 1].id }
      case 'configure':
        return Number.isInteger(priority) && Math.abs(priority) <= 9
          ? { op, stageId, priority, resources: lines }
          : null
    }
  }
  const update = edit()
  const field = 'ml-2 max-w-full rounded bg-surface px-2 py-1 text-fg'
  function select(id: string) {
    setTarget(id)
    const stage = task.stages.find(s => s.id === id)
    setPriority(stage?.priority ?? 0)
    setDraft(op === 'configure' ? (stage?.resources?.join('\n') ?? '') : '')
  }
  return (
    <details className="mt-2 text-meta">
      <summary className="cursor-pointer">
        {l('title')} · v{task.revision}
      </summary>
      <div className="mt-2 grid gap-2">
        {task.spec.facts?.length ? (
          <details>
            <summary>{l('facts')}</summary>
            <ul>
              {task.spec.facts.map((f, i) => (
                <li key={i}>
                  {f.ref} · {f.origin === 'inferred' ? l('inferred') : f.origin === 'user' ? l('user') : f.origin} ·{' '}
                  {f.text}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
        {task.stages.every(s => !s.attempt) && (
          <PlanChoices
            spec={task.spec}
            budget={task.budget}
            preference={task.preference ?? 'balanced'}
            onPreference={p => onCommand({ type: 'preference', preference: p })}
            onStrategy={s =>
              onCommand({
                type: 'selectPlan',
                strategy: s ?? planCandidates(task.spec, task.budget, task.preference)[0].strategy,
              })
            }
          />
        )}
        <label>
          {l('action')}
          <select
            className={field}
            value={op}
            onChange={e => {
              const next = e.target.value as Exclude<EditPlan['op'], 'execution'>
              setOp(next)
              setTarget('')
              setDraft('')
              setPriority(0)
              if (next === 'configure') {
                const s = task.stages.find(s => s.state === 'pending' && !s.attempt)
                setDraft(s?.resources?.join('\n') ?? '')
                setPriority(s?.priority ?? 0)
              }
            }}
          >
            {(['insert', 'split', 'merge', 'configure', 'alternate', 'skip'] as const).map(value => (
              <option key={value} value={value}>
                {l(value)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {l(op === 'insert' ? 'after' : 'stage')}
          <select className={field} value={selected?.id ?? ''} onChange={e => select(e.target.value)}>
            {op === 'insert' && <option value="">{l('independent')}</option>}
            {editable.map(s => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))}
          </select>
        </label>
        {op === 'configure' && (
          <label>
            {l('priority')}
            <input
              className={field}
              type="number"
              min="-9"
              max="9"
              value={priority}
              onChange={e => setPriority(e.target.valueAsNumber)}
            />
          </label>
        )}
        {op !== 'merge' && op !== 'skip' && (
          <label>
            {l(op === 'configure' ? 'resources' : op === 'split' ? 'lines' : 'text')}
            <textarea
              className="mt-1 block w-full rounded border border-edge bg-transparent p-2"
              rows={3}
              maxLength={20000}
              value={draft}
              onChange={e => setDraft(e.target.value)}
            />
          </label>
        )}
        <button
          type="button"
          disabled={!update}
          className="justify-self-start rounded bg-hover px-3 py-1 disabled:opacity-50"
          onClick={() => {
            if (update) onCommand({ type: 'editPlan', revision: task.revision, edit: update })
          }}
        >
          {l('apply')}
        </button>
      </div>
    </details>
  )
}
