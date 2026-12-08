import { useState } from 'react'
import { useEngineCatalog } from '@/features/engine/catalog'
import type { ComposerController } from '@/features/engine'
import type { SessionSnapshot } from '@pixelsky/protocol'
import type { ExecutionRoute, Task, Preference, Command } from '../../../../../shared/aosk'
import { allowedEfforts, recommendExecution } from '../../../../../shared/aosk/execution'
import { tr } from '@/i18n/core'

export function useExecutionRoute(
  live: ComposerController,
  snap: SessionSnapshot | null,
  enabled: boolean,
  preference: Preference,
) {
  const [draft, setDraft] = useState<'auto' | ExecutionRoute | null>('auto')
  const catalog = useEngineCatalog(live.engine?.id ?? 'codex', enabled && live.source === 'self' && !!live.engine)
  const models = live.source === 'self' ? (catalog?.models ?? []) : []
  const channel =
    live.source === 'self'
      ? 'self'
      : live.source === 'platform' && live.groupId
        ? 'platform:' + live.groupId
        : live.source === 'custom' && live.providerId
          ? 'custom:' + live.providerId
          : null
  const binding: ExecutionRoute | null =
    live.engine && channel && !live.pendingSource && !live.pendingEngine
      ? { engine: live.engine.id, channel, model: live.model, effort: live.effort }
      : null
  const flags = snap?.record.engine === binding?.engine ? snap?.flags : undefined
  const hasCatalog = models.length > 0 || (flags?.efforts?.model === binding?.model && !!flags?.efforts?.efforts.length)
  const recommended = binding && hasCatalog ? recommendExecution(binding, models, flags, preference) : null
  const selected =
    draft === 'auto'
      ? recommended && binding && (recommended.model !== binding.model || recommended.effort !== binding.effort)
        ? recommended
        : null
      : draft
  return { draft, setDraft, binding, recommended, selected, models, flags }
}

const field = 'max-w-full rounded bg-surface px-2 py-1 text-fg'
const describe = (r: ExecutionRoute | null | undefined) =>
  r
    ? [r.engine, r.model ?? tr('aoskRoute.defaultModel'), r.effort ?? tr('aoskExec.defaultEffort')].join(' · ')
    : tr('aoskRoute.unavailable')
export function ExecutionRouteEditor({
  config: c,
  task,
  onCommand,
}: {
  config: ReturnType<typeof useExecutionRoute>
  task: Task | null
  onCommand: (c: Command) => void
}) {
  const [stageId, setStageId] = useState('')
  const pending = task?.stages.filter(s => s.state === 'pending' && !s.attempt) ?? []
  const editing = task && !['cancelled', 'completed'].includes(task.state)
  const stage = editing ? (pending.find(s => s.id === stageId) ?? pending[0]) : undefined
  const active = stage?.execution ?? (!editing && c.draft !== 'auto' ? c.draft : null)
  const model = active ? active.model : (c.binding?.model ?? null)
  const options = [...new Set([...(c.binding?.model ? [c.binding.model] : []), ...c.models.map(m => m.id)])]
  const levels = allowedEfforts(model, c.binding?.model ?? null, c.models, c.flags)
  const set = (route: ExecutionRoute | null) => {
    if (editing && stage)
      onCommand({ type: 'editPlan', revision: task.revision, edit: { op: 'execution', stageId: stage.id, route } })
    else c.setDraft(route)
  }
  const unavailable = !!(
    active &&
    (active.channel !== c.binding?.channel ||
      active.engine !== c.binding?.engine ||
      (active.model !== null && !options.includes(active.model)) ||
      (active.effort !== null && !levels.includes(active.effort)))
  )
  return (
    <details className="rounded-md border border-line p-2 text-meta">
      <summary className="cursor-pointer">{tr('aoskExec.title')}</summary>
      <div className="mt-2 space-y-2">
        <p>
          {tr('aoskExec.recommended')} · {describe(c.recommended)}
        </p>
        {editing && !!pending.length && (
          <label>
            {tr('aoskPlan.stage')}{' '}
            <select className={field} value={stage?.id} onChange={e => setStageId(e.target.value)}>
              {pending.map(s => (
                <option key={s.id} value={s.id}>
                  {s.title}
                </option>
              ))}
            </select>
          </label>
        )}
        {c.binding && (!editing || stage) && (
          <>
            <p>
              {active
                ? tr('aoskExec.locked') + ' · ' + describe(active)
                : c.draft === 'auto' && !editing
                  ? tr('aoskExec.auto')
                  : tr('aoskExec.follow')}
            </p>
            {unavailable && (
              <p role="alert" className="text-warn">
                {tr('aoskRoute.unavailable')}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <label>
                {tr('aoskRoute.model')}{' '}
                <select
                  className={field}
                  value={model ?? ''}
                  onChange={e => set({ ...c.binding!, model: e.target.value || null, effort: null })}
                >
                  {c.binding.model === null && <option value="">{tr('aoskRoute.defaultModel')}</option>}
                  {options.map(m => (
                    <option key={m}>{m}</option>
                  ))}
                </select>
              </label>
              <label>
                {tr('aoskExec.effort')}{' '}
                <select
                  className={field}
                  value={active?.effort ?? ''}
                  onChange={e => {
                    const effort = levels.find(level => level === e.target.value) ?? null
                    set({ ...c.binding!, model, effort })
                  }}
                >
                  <option value="">{tr('aoskExec.defaultEffort')}</option>
                  {levels.map(e => (
                    <option key={e}>{e}</option>
                  ))}
                </select>
              </label>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                className={field}
                disabled={!c.recommended}
                onClick={() => (editing ? set(c.recommended) : c.setDraft('auto'))}
              >
                {tr('aoskExec.apply')}
              </button>
              <button
                type="button"
                className={field}
                onClick={() =>
                  set({
                    ...c.binding!,
                    model,
                    effort:
                      active?.effort ??
                      (c.binding!.effort && levels.includes(c.binding!.effort) ? c.binding!.effort : null),
                  })
                }
              >
                {tr('aoskExec.pin')}
              </button>
              <button type="button" className={field} onClick={() => set(null)}>
                {tr('aoskExec.follow')}
              </button>
            </div>
          </>
        )}
      </div>
    </details>
  )
}
