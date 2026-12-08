import { useEffect, useRef, useState } from 'react'
import type { Item } from '@pixelsky/protocol'
import type { AiChannelRequest, AiCommitResult } from '../../../../shared/types/ai'
import { ConfirmDialog } from '@/ui/ConfirmDialog'
import { CopyButton } from '@/ui'
import { useI18n } from '@/i18n/I18nProvider'
import { cleanIpcError } from '@/features/account/useStore'
import { platformModels } from '@/features/account/platform'
import { commitGroups } from '@/features/settings/aiCommit'
import { useCommitChannels } from '@/features/settings/models/useCommitChannels'
import { selfModelOptions } from '@/features/engine/labels'
import { problemText } from '@/features/panel/git/AiCommit'
import { conversationSummaryInput } from './conversationSummary'

type Route = Omit<AiChannelRequest, 'requestId'>
type Choice = { id: string; label: string; route: Route }

export function ConversationSummaryDialog({ items, onClose }: { items: readonly Item[]; onClose: () => void }) {
  const { t, locale } = useI18n()
  const channels = useCommitChannels()
  const [scope] = useState(() => conversationSummaryInput(items))
  const [choice, setChoice] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<Extract<AiCommitResult, { ok: true }> | null>(null)
  const pending = useRef<string | null>(null)
  useEffect(() => () => {
    if (pending.current) void window.pixelsky?.ai.cancel(pending.current).catch(() => {})
    pending.current = null
  }, [])

  const options: Choice[] = []
  const ready = (source: Route['source']) => channels.channels.ready.some(row => row.source === source && row.state.kind === 'ready')
  const add = (route: Route, modelLabel: string, providerLabel = channels.name(route.source)) => {
    const id = JSON.stringify([route.source, route.providerId, route.model])
    if (!options.some(option => option.id === id)) options.push({ id, label: `${providerLabel} · ${modelLabel}`, route })
  }
  if (ready('codex')) for (const model of channels.codexModels ?? [])
    add({ source: 'codex', model: model.id, groups: [], providerId: null }, model.label)
  if (ready('claude')) for (const model of selfModelOptions('claude', undefined))
    if (model.value) add({ source: 'claude', model: model.value, groups: [], providerId: null }, model.label)
  for (const provider of channels.providers) {
    if (!provider.keyHint) continue
    for (const model of provider.models)
      add({ source: 'custom', model: model.id, groups: [], providerId: provider.id }, model.id, provider.name)
  }
  if (ready('platform')) for (const model of platformModels(channels.platform.groups)) {
    const groups = commitGroups(channels.platform.groups, model, null, channels.platform.groupId).slice(0, 1)
    if (groups.length) add({ source: 'platform', model, groups, providerId: null }, model)
  }
  const selected = options.find(option => option.id === choice)
  const stop = () => {
    const request = pending.current
    pending.current = null
    if (request) void window.pixelsky?.ai.cancel(request).catch(() => {})
    setBusy(false)
  }
  const run = async () => {
    const api = window.pixelsky?.ai
    if (!api || !selected || !scope.transcript || pending.current) return
    const id = crypto.randomUUID()
    pending.current = id
    setBusy(true)
    setError('')
    setResult(null)
    try {
      const reply = await api.summarizeConversation({
        ...selected.route, requestId: id, transcript: scope.transcript,
        partial: scope.partial, uiLanguage: locale === 'en-US' ? 'en' : 'zh',
      })
      if (pending.current !== id) return
      if (reply.ok) setResult(reply)
      else if (reply.problem !== 'cancelled')
        setError(problemText({ ...reply, model: selected.route.model, source: selected.route.source }, selected.label))
    } catch (cause) {
      if (pending.current === id) setError(cleanIpcError(cause, t('conversationSummary.failed')))
    } finally {
      if (pending.current === id) {
        pending.current = null
        setBusy(false)
      }
    }
  }
  return (
    <ConfirmDialog
      title={t('conversationSummary.title')}
      confirmLabel={t('conversationSummary.run')}
      cancelLabel={t('conversationSummary.close')}
      busy={busy}
      wide
      error={error}
      hideConfirm={!!result}
      confirmDisabled={!selected || !scope.transcript}
      onConfirm={() => void run()}
      onCancel={onClose}
      description={
        <div className="grid gap-3">
          <p>{t('conversationSummary.scope')}</p>
          <label className="grid gap-1">
            <span>{t('conversationSummary.model')}</span>
            <select value={choice} disabled={busy || !!result} onChange={event => setChoice(event.target.value)}
              className="w-full rounded-md border border-line-card bg-app px-2 py-1.5 text-fg">
              <option value="">{t(options.length ? 'conversationSummary.choose' : 'conversationSummary.noModels')}</option>
              {options.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
            </select>
          </label>
          <details className="rounded-md border border-line-card p-2">
            <summary className="cursor-pointer">{t('conversationSummary.preview', { n: scope.included, total: scope.total })}</summary>
            <textarea aria-label={t('conversationSummary.transcript')} readOnly value={scope.transcript} rows={8}
              className="mt-2 w-full resize-y rounded-md bg-app p-2 text-label text-fg" />
          </details>
          {scope.partial && <p className="text-warn">{t('conversationSummary.partial')}</p>}
          {!scope.transcript && <p>{t('conversationSummary.empty')}</p>}
          {busy && <button type="button" onClick={stop} className="justify-self-end rounded px-2 py-1 hover:bg-hover">
            {t('conversationSummary.stop')}
          </button>}
          {result && (
            <section className="grid gap-2 border-t border-line-card pt-2">
              <div className="flex items-center justify-between gap-2">
                <span>{t('conversationSummary.result', { model: result.model })}</span>
                <CopyButton text={result.message} />
              </div>
              <div className="whitespace-pre-wrap break-words text-fg">{result.message}</div>
            </section>
          )}
        </div>
      }
    />
  )
}
