import { useEffect, useRef, useState } from 'react'
import { AOSK_ROLES, type AoskRole, type AoskModelResult, type AoskModelRequest } from '../../../../shared/types/ai'
import { tr } from '@/i18n/core'
import { AssessmentPool } from './aosk/requestPool'
import type { BackgroundRoutes } from '../../../../shared/aosk/assessment/record'
import { Select } from '@/ui'
import { platformModels } from '@/features/account/platform'
import { effectiveSource, commitCodexModel, useAiCommitSettings } from '@/features/settings/aiCommit'
import { useCommitChannels } from '@/features/settings/models/useCommitChannels'
import { channelRequest, problemText } from '@/features/panel/git/AiCommit'
import {
  chooseRoleRoute,
  fallbackModel,
  parsePreference,
  routeId,
  type RoleRoute,
  type RoutePreference,
  type RouteMode,
} from './aosk/routePolicy'

const storageKey = 'pixelsky.aosk.roleRoutes.v1'
const read = () => {
  try {
    return parsePreference(JSON.parse(localStorage.getItem(storageKey) ?? 'null'))
  } catch {
    return parsePreference(null)
  }
}
interface RoleReceipt {
  fallbackFrom?: string
  source: string
  model: string
  inTokens: number | null
  outTokens: number | null
  elapsed: number
  problem?: string
}
type Input = Pick<AoskModelRequest, 'role' | 'goal' | 'evidence' | 'language'>

export function useAoskRoutes(tokenBudget: number | null = null) {
  const [prefs, setPrefs] = useState(read)
  const [receipts, setReceipts] = useState<Partial<Record<AoskRole, RoleReceipt>>>({})
  const [saveIssue, setSaveIssue] = useState(false)
  const { model } = useAiCommitSettings()
  const channels = useCommitChannels()
  const running = useRef(new Set<AbortController>())
  const [pool] = useState(() => new AssessmentPool())
  useEffect(() => {
    const update = (event: StorageEvent) => {
      if (event.key === null || event.key === storageKey) setPrefs(read())
    }
    window.addEventListener('storage', update)
    const calls = running.current
    return () => {
      window.removeEventListener('storage', update)
      for (const call of calls) call.abort()
    }
  }, [])
  function change(next: RoutePreference) {
    setPrefs(next)
    try {
      localStorage.setItem(storageKey, JSON.stringify(next))
      setSaveIssue(false)
    } catch {
      setSaveIssue(true)
    }
  }
  const available: RoleRoute[] = []
  for (const { source } of channels.channels.ready) {
    if (source === 'custom') {
      for (const p of channels.providers.filter(p => p.keyHint))
        for (const m of p.models) available.push({ source, providerId: p.id, model: m.id })
    } else {
      const models =
        source === 'codex'
          ? ['', ...(channels.codexModels ?? []).map(m => m.id)]
          : source === 'claude'
            ? ['', 'haiku', 'sonnet', 'opus']
            : source === 'platform'
              ? platformModels(channels.platform.groups)
              : ['']
      for (const model of new Set(models)) available.push({ source, model })
    }
  }
  const source = effectiveSource(model, channels.ctx)
  function autoRoute(role: AoskRole): RoleRoute | null {
    if (!channels.channels.ready.some(c => c.source === source)) return null
    if (source === 'custom') {
      const p =
        channels.providers.find(p => p.id === model.providerId) ??
        (!model.providerId ? channels.providers[0] : undefined)
      if (!p?.keyHint) return null
      return available.find(r => r.providerId === p.id && r.model === (model.providerModel ?? p.models[0]?.id)) ?? null
    }
    let choice =
      source === 'codex'
        ? (commitCodexModel(model.codexModel, channels.codexModels) ?? '')
        : source === 'claude'
          ? (model.claudeModel ?? '')
          : source === 'platform'
            ? model.model
            : ''
    // Only upgrade an automatic model choice within the user's subscription, for decisions that need it.
    if (source === 'codex' && model.codexModel === 'auto-mini' && ['judge', 'plan', 'review'].includes(role))
      choice = channels.codexModels?.find(m => m.isDefault)?.id ?? choice
    return { source, model: choice }
  }
  const label = (r: RoleRoute) =>
    [
      channels.name(r.source),
      r.providerId ? channels.providers.find(p => p.id === r.providerId)?.name : null,
      r.model || tr('aoskRoute.defaultModel'),
    ]
      .filter(Boolean)
      .join(' · ')
  const resolve = (selected: RoleRoute) =>
    channelRequest(
      selected.source,
      {
        ...model,
        model: selected.model,
        providerId: selected.providerId ?? null,
        providerModel: selected.model,
        codexModel: selected.model || null,
        claudeModel: selected.model || null,
      },
      channels,
    )
  async function bind(language: 'zh' | 'en'): Promise<BackgroundRoutes> {
    const email = channels.platform.email
    const account = email
      ? Array.from(
          new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(email.toLowerCase()))),
          b => b.toString(16).padStart(2, '0'),
        ).join('')
      : null
    const models: BackgroundRoutes['models'] = {}
    for (const role of ['supervise', 'judge', 'distill', 'review'] as const) {
      const selected = chooseRoleRoute(prefs, role, autoRoute(role), available)
      if (!selected) continue
      const config = await resolve(selected)
      if (
        'request' in config &&
        (selected.source !== 'custom' ||
          (config.request.providerId === selected.providerId && config.request.model === selected.model))
      ) {
        models[role] = { ...config.request, groups: config.request.groups.slice(0, 1) }
      }
    }
    return { language, account, models }
  }
  async function assess(input: Input, signal?: AbortSignal): Promise<AoskModelResult> {
    const selected = chooseRoleRoute(prefs, input.role, autoRoute(input.role), available)
    let fallbackFrom: string | undefined
    const begin = performance.now()
    const finish = (res: AoskModelResult): AoskModelResult => {
      setReceipts(prev => ({
        ...prev,
        [input.role]: {
          fallbackFrom,
          source: selected ? channels.name(selected.source) : '',
          model: res.ok ? res.model || selected?.model || '' : (selected?.model ?? ''),
          inTokens: res.ok ? (res.usage?.input ?? null) : null,
          outTokens: res.ok ? (res.usage?.output ?? null) : null,
          elapsed: Math.round(performance.now() - begin),
          ...(!res.ok
            ? {
                problem: selected
                  ? problemText(
                      { ...res, source: selected.source, model: selected.model },
                      channels.name(selected.source),
                    ) || res.problem
                  : res.detail,
              }
            : {}),
        },
      }))
      return res
    }
    if (tokenBudget !== null) return finish({ ok: false, problem: 'failed', detail: tr('aoskRoute.budget') })
    if (!selected || !window.pixelsky?.ai.aosk)
      return finish({ ok: false, problem: 'model', detail: tr('aoskRoute.unavailable') })
    const ctrl = new AbortController()
    const api = window.pixelsky.ai
    const stop = () => ctrl.abort()
    signal?.addEventListener('abort', stop, { once: true })
    running.current.add(ctrl)
    try {
      if (signal?.aborted) return finish({ ok: false, problem: 'cancelled', detail: '' })
      const channel = await resolve(selected)
      if (ctrl.signal.aborted) return finish({ ok: false, problem: 'cancelled', detail: '' })
      if ('problem' in channel) return finish({ ok: false, ...channel })
      if (
        selected.source === 'custom' &&
        (channel.request.providerId !== selected.providerId || channel.request.model !== selected.model)
      )
        return finish({ ok: false, problem: 'provider', detail: tr('aoskRoute.unavailable') })
      const body = { ...input, ...channel.request }
      const request = (body: typeof input & typeof channel.request) =>
        pool.run(JSON.stringify(body), ctrl.signal, async signal => {
          const requestId = crypto.randomUUID()
          const stop = () => {
            void api.cancel(requestId).catch(() => {})
          }
          signal.addEventListener('abort', stop, { once: true })
          try {
            return await api.aosk({ ...body, requestId })
          } finally {
            signal.removeEventListener('abort', stop)
          }
        })
      let result = await request(body)
      if (!result.ok && !ctrl.signal.aborted && model.codexModel === 'auto-mini') {
        const next = fallbackModel(
          input.role,
          prefs,
          selected,
          result.problem,
          channels.codexModels?.find(m => m.isDefault)?.id,
        )
        if (next) {
          fallbackFrom = selected.model
          result = await request({ ...body, model: next })
        }
      }
      return finish(result)
    } catch (e) {
      return finish({ ok: false, problem: 'failed', detail: e instanceof Error ? e.message : String(e) })
    } finally {
      running.current.delete(ctrl)
      signal?.removeEventListener('abort', stop)
    }
  }
  return { assess, bind, prefs, change, receipts, available, label, autoRoute, saveIssue }
}
export function AoskRoutes({ routes: r }: { routes: ReturnType<typeof useAoskRoutes> }) {
  const [role, setRole] = useState<AoskRole>('supervise')
  const options = r.available.map(route => ({ value: routeId(route), label: r.label(route) }))
  const selected = chooseRoleRoute(r.prefs, role, r.autoRoute(role), r.available)
  return (
    <details className="rounded-md border border-line p-2 text-meta">
      <summary className="cursor-pointer">{tr('aoskRoute.title')}</summary>
      <div className="mt-2 grid gap-2">
        <Select<RouteMode>
          label={tr('aoskRoute.strategy')}
          value={r.prefs.mode}
          onChange={mode => r.change({ ...r.prefs, mode })}
          options={(['auto', 'manual', 'mixed'] as const).map(value => ({ value, label: tr(`aoskRoute.${value}`) }))}
        />
        <Select<AoskRole>
          label={tr('aoskRoute.role')}
          value={role}
          onChange={setRole}
          options={AOSK_ROLES.map(value => ({ value, label: tr(`aoskRoute.${value}`) }))}
        />
        {r.prefs.mode !== 'auto' && (
          <Select
            label={tr('aoskRoute.model')}
            value={r.prefs.pins[role] ?? ''}
            onChange={value => r.change({ ...r.prefs, pins: { ...r.prefs.pins, [role]: value } })}
            options={[
              { value: '', label: tr(r.prefs.mode === 'mixed' ? 'aoskRoute.auto' : 'aoskRoute.choose') },
              ...options,
            ]}
          />
        )}
        <p>{selected ? r.label(selected) : tr('aoskRoute.unavailable')}</p>
        {r.saveIssue && <p role="alert">{tr('aoskRoute.saveIssue')}</p>}
        {AOSK_ROLES.map(role => {
          const receipt = r.receipts[role]
          return (
            receipt && (
              <p key={role} className={receipt.problem ? 'text-warn' : 'text-fg-muted'}>
                {tr(`aoskRoute.${role}`)} · {receipt.source} {receipt.fallbackFrom && receipt.fallbackFrom + ' → '}
                {receipt.model} · {receipt.elapsed} ms ·{' '}
                {receipt.problem ??
                  tr('aoskRoute.tokens', { input: receipt.inTokens ?? '—', output: receipt.outTokens ?? '—' })}
              </p>
            )
          )
        })}
      </div>
    </details>
  )
}
