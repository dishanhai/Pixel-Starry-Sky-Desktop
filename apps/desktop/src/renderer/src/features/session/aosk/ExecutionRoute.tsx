import { useState } from 'react'
import { useEngineCatalog } from '@/features/engine/catalog'
import type { ComposerController } from '@/features/engine'
import { usePlatform } from '@/features/account/platform'
import { providersFor, useProviders } from '@/features/account/providers'
import { Select } from '@/ui'
import type { SessionSnapshot } from '@pixelsky/protocol'
import type { ExecutionRoute, Task, Preference, Command } from '../../../../../shared/aosk'
import { allowedEfforts, recommendExecution, type StageModel } from '../../../../../shared/aosk/execution'
import { tr } from '@/i18n/core'

export function useExecutionRoute(
  live: ComposerController,
  snap: SessionSnapshot | null,
  enabled: boolean,
  preference: Preference,
) {
  const [draft, setDraft] = useState<'auto' | ExecutionRoute | null>('auto')
  const catalog = useEngineCatalog(live.engine?.id ?? 'codex', enabled && live.source === 'self' && !!live.engine)
  const engine = live.engine?.id ?? 'codex'
  const platform = usePlatform(engine)
  const { providers } = useProviders()
  const group = live.source === 'platform' ? platform.groups.find(g => g.id === live.groupId) : undefined
  const provider = live.source === 'custom'
    ? providersFor(providers, engine).find(p => p.id === live.providerId && p.keyHint)
    : undefined
  const models: StageModel[] = live.source === 'self' ? (catalog?.models ?? [])
    : (provider?.models.map(m => m.id) ?? group?.models ?? []).map(id => ({ id, efforts: [] }))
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
  const modelChoices = [
    ...(c.binding?.model === null ? [{ value: '', label: tr('aoskRoute.defaultModel') }] : []),
    ...options.map(id => ({ value: id, label: c.models.find(m => m.id === id)?.label ?? id })),
  ]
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
          {tr('aoskExec.recommended')} · {c.recommended ? describe(c.recommended) : tr('aoskExec.follow')}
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
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="min-w-0 space-y-1">
                <div>{tr('aoskRoute.model')}</div>
                <Select
                  fitContent
                  label={tr('aoskRoute.model')}
                  value={model ?? ''}
                  options={modelChoices}
                  onChange={value => set({ ...c.binding!, model: value || null, effort: null })}
                />
                {!c.models.length && <p className="text-fg-muted">{tr('aoskExec.catalogUnavailable')}</p>}
              </div>
              <div className="min-w-0 space-y-1">
                <div>{tr('aoskExec.effort')}</div>
                <Select
                  label={tr('aoskExec.effort')}
                  value={active?.effort ?? ''}
                  options={[{ value: '', label: tr('aoskExec.defaultEffort') }, ...levels.map(e => ({ value: e, label: e }))]}
                  onChange={value => set({ ...c.binding!, model, effort: levels.find(level => level === value) ?? null })}
                />
              </div>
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
