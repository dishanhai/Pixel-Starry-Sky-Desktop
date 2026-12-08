import { useEffect, useRef, useState } from 'react'
import { AOSK_ROLES, type AoskRole, type AoskModelResult, type AoskModelRequest } from '../../../../shared/types/ai'
import { tr } from '@/i18n/core'
import { AssessmentPool } from './aosk/requestPool'
import { aoskModelLabel } from './aosk/modelIdentity'
import type { BackgroundRoutes } from '../../../../shared/aosk/assessment/record'
import { Select } from '@/ui'
import { platformModels } from '@/features/account/platform'
import { useAiCommitSettings } from '@/features/settings/aiCommit'
import type { ExecutionRoute } from '../../../../shared/aosk'
import { useCommitChannels } from '@/features/settings/models/useCommitChannels'
import { channelRequest, problemText } from '@/features/panel/git/AiCommit'
import {
  selectAoskRoute,
  sessionRoleRoute,
  migrateRoleRoutes,
  routeId,
  type RoleRoute,
} from './aosk/routePolicy'

const storageKey = 'pixelsky.aosk.modelRoute.v2'
const read = () => {
  try {
    return localStorage.getItem(storageKey) ?? migrateRoleRoutes(JSON.parse(localStorage.getItem('pixelsky.aosk.roleRoutes.v1') ?? 'null'))
  } catch {
    return ''
  }
}
interface RoleReceipt {
  source: string
  requestedModel?: string
  reportedModel: string | null
  inTokens: number | null
  outTokens: number | null
  elapsed: number
  problem?: string
}
type Input = Pick<AoskModelRequest, 'role' | 'goal' | 'evidence' | 'language' | 'purpose'>

export function useAoskRoutes(binding: ExecutionRoute | null, tokenBudget: number | null = null, sessionId?: string | null) {
  const [choice, setChoice] = useState(read)
  const [receipts, setReceipts] = useState<Partial<Record<AoskRole, RoleReceipt>>>({})
  const [saveIssue, setSaveIssue] = useState(false)
  const { model } = useAiCommitSettings()
  const channels = useCommitChannels()
  const running = useRef(new Set<AbortController>())
  const [pool] = useState(() => new AssessmentPool())
  useEffect(() => {
    const update = (event: StorageEvent) => {
      if (event.key === null || event.key === storageKey) setChoice(read())
    }
    window.addEventListener('storage', update)
    const calls = running.current
    return () => {
      window.removeEventListener('storage', update)
      for (const call of calls) call.abort()
    }
  }, [])
  function change(next: string) {
    setChoice(next)
    try {
      localStorage.setItem(storageKey, next)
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
  const selected = selectAoskRoute(choice, sessionRoleRoute(binding, available), available)
  const bindingKey = JSON.stringify([selected, channels.platform.email, channels.platform.groupId])
  const label = (r: RoleRoute) =>
    [
      channels.name(r.source),
      r.providerId ? channels.providers.find(p => p.id === r.providerId)?.name : null,
      r.model || tr('aoskRoute.defaultModel'),
    ]
      .filter(Boolean)
      .join(' · ')
  const resolve = async (selected: RoleRoute) => {
    const config = await channelRequest(
      selected.source,
      {
        ...model,
        model: selected.model,
        groupId: selected.source === 'platform' ? selected.groupId ?? null : null,
        providerId: selected.providerId ?? null,
        providerModel: selected.model,
        codexModel: selected.model || null,
        claudeModel: selected.model || null,
      },
      channels,
    )
    if ('problem' in config) return config
    const route = config.request
    if (selected.source === 'custom' &&
      (route.providerId !== selected.providerId || route.model !== selected.model))
      return { problem: 'provider' as const, detail: tr('aoskRoute.unavailable') }
    return { request: { ...route, groups: route.groups.slice(0, 1) } }
  }
  async function bind(language: 'zh' | 'en'): Promise<BackgroundRoutes> {
    const email = channels.platform.email
    const account = email
      ? Array.from(
          new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(email.toLowerCase()))),
          b => b.toString(16).padStart(2, '0'),
        ).join('')
      : null
    const config = selected ? await resolve(selected) : null
    const route = config && 'request' in config ? config.request : null
    return { language, account, route }
  }
  async function assess(input: Input, signal?: AbortSignal): Promise<AoskModelResult> {
    const begin = performance.now()
    const finish = (res: AoskModelResult): AoskModelResult => {
      setReceipts(prev => ({
        ...prev,
        [input.role]: {
          source: selected ? channels.name(selected.source) : '',
          requestedModel: res.ok ? res.requestedModel : selected?.model,
          reportedModel: res.ok ? res.reportedModel ?? null : null,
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
    if (!window.pixelsky?.ai.aosk)
      return finish({ ok: false, problem: 'failed', detail: tr('aoskRoute.bridgeUnavailable') })
    if (!selected)
      return finish({ ok: false, problem: 'model', detail: tr('aoskRoute.selectModel') })
    const ctrl = new AbortController()
    const api = window.pixelsky.ai
    const supervision = window.pixelsky.aosk
    const stop = () => ctrl.abort()
    signal?.addEventListener('abort', stop, { once: true })
    running.current.add(ctrl)
    try {
      if (signal?.aborted) return finish({ ok: false, problem: 'cancelled', detail: '' })
      const channel = await resolve(selected)
      if (ctrl.signal.aborted) return finish({ ok: false, problem: 'cancelled', detail: '' })
      if ('problem' in channel) return finish({ ok: false, ...channel,
        detail: problemText({ ...channel, source: selected.source, model: selected.model }, channels.name(selected.source)) || channel.detail })
      const body = { ...input, ...channel.request }
      const request = (body: typeof input & typeof channel.request) =>
        pool.run(JSON.stringify(body), ctrl.signal, async signal => {
          const requestId = crypto.randomUUID()
          const stop = () => {
            void (sessionId ? supervision.cancelAssessment(sessionId, requestId) : api.cancel(requestId)).catch(() => {})
          }
          signal.addEventListener('abort', stop, { once: true })
          try {
            return await (sessionId ? supervision.assess(sessionId, { ...body, requestId }) : api.aosk({ ...body, requestId }))
          } finally {
            signal.removeEventListener('abort', stop)
          }
        })
      return finish(await request(body))
    } catch (e) {
      return finish({ ok: false, problem: 'failed', detail: e instanceof Error ? e.message : String(e) })
    } finally {
      running.current.delete(ctrl)
      signal?.removeEventListener('abort', stop)
    }
  }
  return { assess, bind, bindingKey, choice, change, receipts, available, label, selected, saveIssue }
}
export function AoskRoutes({ routes: r }: { routes: ReturnType<typeof useAoskRoutes> }) {
  const options = r.available.map(route => ({ value: routeId(route), label: r.label(route) }))
  return (
    <details className="rounded-md border border-line p-2 text-meta">
      <summary className="cursor-pointer">{tr('aoskRoute.title')}</summary>
      <div className="mt-2 grid gap-2">
        <Select
          label={tr('aoskRoute.model')}
          value={r.choice}
          onChange={r.change}
          options={[
            { value: '', label: tr('aoskRoute.auto') },
            ...(r.choice && !options.some(option => option.value === r.choice)
              ? [{ value: r.choice, label: tr('aoskRoute.unavailable') }]
              : []),
            ...options,
          ]}
        />
        <p>{r.selected ? r.label(r.selected) : tr('aoskRoute.unavailable')}</p>
        {r.saveIssue && <p role="alert">{tr('aoskRoute.saveIssue')}</p>}
        {AOSK_ROLES.map(role => {
          const receipt = r.receipts[role]
          return (
            receipt && (
              <p key={role} className={receipt.problem ? 'text-warn' : 'text-fg-muted'}>
                {tr(`aoskRoute.${role}`)} · {receipt.source}
                {' · '}{aoskModelLabel(receipt)} · {receipt.elapsed} ms ·{' '}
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
