import { useEffect, useState } from 'react'
import type { AccountQuota, EngineAccountQuota, EngineAccounts, QuotaWindow } from '@pixelsky/protocol'
import { isChatGptProPlan } from '@pixelsky/protocol'
import { useI18n } from '@/i18n/I18nProvider'
import { loadAccountsQuota, useAccounts, useAccountsQuota } from '@/features/model-channels/accountsStore'
import { planInfo } from '@/features/model-channels/plans'
import { QUOTA_LINKS } from '@/features/session/quota/quotaModel'
import { useObservedQuota } from '@/features/session/quota/quotaStore'

export function dotSubscription(
  accountId: string,
  accounts: EngineAccounts | null,
  quotas: readonly EngineAccountQuota[],
  observed: AccountQuota | null = null,
  now = Date.now(),
) {
  const account = accounts?.accounts.find(row => row.id === accountId && row.status === 'ok')
  const quota = account ? quotas.find(row => row.id === account.id) : undefined
  const email = account?.email?.trim().toLowerCase()
  const shared = email && observed?.provider === 'chatgpt' && observed.account?.trim().toLowerCase() === email
    ? observed
    : null
  const window = (id: string) => {
    const valid = (item: QuotaWindow) => item.id === id && (item.resetsAt === null || item.resetsAt > now)
    const direct = quota?.windows.find(valid)
    const cached = shared?.windows.find(valid)
    if (cached && (!direct || (shared?.observedAt ?? 0) > (quota?.observedAt ?? 0)))
      return { value: cached, at: shared?.observedAt ?? null, cached: true }
    return { value: direct ?? null, at: direct ? quota?.observedAt ?? null : null, cached: false }
  }
  const showShort = !!account?.plan && !isChatGptProPlan(account.plan)
  const short = showShort ? window('five_hour') : { value: null, at: null, cached: false }
  const weekly = window('seven_day')
  return {
    plan: planInfo('chatgpt', account?.plan)?.label ?? null,
    short: short.value,
    showShort,
    weekly: weekly.value,
    observedAt: Math.max(short.at ?? 0, weekly.at ?? 0) || null,
    cached: short.cached || weekly.cached,
    stale: !!quota?.error,
    ready: !!account,
  }
}

export function DotQuotaPanel({ accountId, dotUrl }: { accountId: string; dotUrl: string }) {
  const accounts = useAccounts('codex')
  const quotas = useAccountsQuota('codex')
  const observed = useObservedQuota('chatgpt')
  const [pending, setPending] = useState(0)
  const refreshing = pending > 0
  const { t, locale } = useI18n()
  const view = dotSubscription(accountId, accounts, quotas, observed)
  const { ready } = view
  useEffect(() => {
    if (!ready) return
    setPending(count => count + 1)
    void loadAccountsQuota('codex').finally(() => setPending(count => count - 1))
  }, [accountId, ready])

  const time = (at: number): string => new Date(at).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' })
  const windowLine = (label: string, window: QuotaWindow | null) => (
    <div className="flex items-start justify-between gap-2">
      <dt>{label}</dt>
      <dd className="text-right tabular-nums">
        {window ? t('dot.quota.remaining', {
          percent: new Intl.NumberFormat(locale, { style: 'percent' }).format(window.rejected ? 0 : 1 - window.usedPercent / 100),
        }) : t(refreshing ? 'dot.quota.loading' : view.stale ? 'dot.quota.readFailed' : 'dot.quota.notReported')}
        {window?.resetsAt && <span className="block text-fg-faint">{t('dot.quota.resetAt', { time: time(window.resetsAt) })}</span>}
      </dd>
    </div>
  )
  return (
    <section aria-label={t('dot.quota.title')}>
      <h3 className="flex items-center justify-between gap-2">
        {t('dot.quota.title')}
        <button type="button" className="dot-small-button" disabled={!ready || refreshing} onClick={() => {
          setPending(count => count + 1)
          void loadAccountsQuota('codex', true).finally(() => setPending(count => count - 1))
        }}>{t('quota.refresh.label')}</button>
      </h3>
      <dl className="grid gap-1.5 text-meta text-fg-muted">
        <div className="flex items-center justify-between gap-2">
          <dt>{t('dot.quota.plan')}</dt>
          <dd className="text-fg">{view.plan ?? t('dot.notLoaded')}</dd>
        </div>
        <div className="flex items-center justify-between gap-2">
          <dt>{t('dot.quota.daily')}</dt>
          <dd><a className="dot-web-link" target="_blank" rel="noreferrer" href={dotUrl}>{t('dot.quota.dailyUnavailable')}</a></dd>
        </div>
      </dl>
      <p className="mt-2 text-meta font-medium">{t('dot.quota.shared')}</p>
      <dl className="mt-1 grid gap-1.5 text-meta text-fg-muted">
        {view.showShort && windowLine(t('dot.quota.fiveHours'), view.short)}
        {windowLine(t('dot.quota.week'), view.weekly)}
      </dl>
      {!!view.observedAt && <p className="mt-1 text-label text-fg-faint">{t('dot.quota.observedAt', { time: time(view.observedAt) })}</p>}
      {view.cached && <p className="text-label text-fg-faint">{t('dot.quota.observedSource')}</p>}
      {view.stale && <p className="text-label text-warn">{t('dot.quota.stale')}</p>}
      <a className="dot-web-link mt-1 text-meta" href={QUOTA_LINKS.chatgpt} target="_blank" rel="noreferrer">{t('dot.quota.manage')}</a>
    </section>
  )
}
