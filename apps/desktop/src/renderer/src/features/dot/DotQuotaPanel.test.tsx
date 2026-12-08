import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { AccountQuota, EngineAccountQuota, EngineAccounts } from '@pixelsky/protocol'
import { I18nProvider } from '@/i18n/I18nProvider'
import { DotQuotaPanel, dotSubscription } from './DotQuotaPanel'

const data = vi.hoisted(() => ({ accounts: null as EngineAccounts | null, quotas: [] as EngineAccountQuota[] }))
vi.mock('@/features/session/quota/quotaStore', () => ({ useObservedQuota: () => null }))
vi.mock('@/features/model-channels/accountsStore', () => ({
  useAccounts: () => data.accounts,
  useAccountsQuota: () => data.quotas,
  loadAccountsQuota: vi.fn(),
}))

const list: EngineAccounts = {
  engine: 'codex', current: 'other',
  accounts: [
    { id: 'other', email: null, plan: 'promax', label: null, addedAt: 1, status: 'ok' },
    { id: 'dot', email: 'dot@example.test', plan: 'pro', label: null, addedAt: 1, status: 'ok' },
  ],
  auto: { enabled: false, order: 'list', switchBack: false, notice: false },
}
const quota: EngineAccountQuota[] = [
  { id: 'other', observedAt: 1, blocked: false, windows: [{ id: 'five_hour', durationMins: 300, usedPercent: 10, resetsAt: null }] },
  { id: 'dot', observedAt: 1, blocked: false, windows: [
    { id: 'five_hour', durationMins: 300, usedPercent: 100, resetsAt: null },
    { id: 'seven_day', durationMins: 10080, usedPercent: 30, resetsAt: null },
    { id: 'mins:1440', durationMins: 1440, usedPercent: 99, resetsAt: 123456 },
  ] },
]

describe('Dot quota panel', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('selects only the Dot-bound account, irrespective of the current Codex account', () => {
    expect(dotSubscription('dot', list, quota)).toMatchObject({
      plan: 'Pro 20x',
      short: null,
      showShort: false,
      weekly: { usedPercent: 30 },
    })
    expect(dotSubscription('missing', list, quota)).toMatchObject({ plan: null, short: null, weekly: null })
    expect(dotSubscription('dot', { ...list, accounts: [] }, quota)).toMatchObject({ plan: null, short: null, weekly: null })
  })

  it('does not show a five-hour line for Pro, even if Codex reports one', () => {
    data.accounts = list
    data.quotas = quota
    vi.stubGlobal('localStorage', { getItem: () => 'en-US', setItem: () => undefined })
    const html = renderToStaticMarkup(
      <I18nProvider>
        <DotQuotaPanel accountId="dot" dotUrl="https://chatgpt.com/dots/example" />
      </I18nProvider>,
    )
    expect(html).toContain('Pro 20x')
    expect(html).toContain('Dot daily allowance')
    expect(html).toContain('View in official Dot')
    expect(html).toContain('Shared Work / Codex allowance')
    expect(html).not.toContain('5 hours')
    expect(html).toContain('70% remaining')
    expect(html).not.toContain('1% remaining')
    expect(html).not.toContain('90% remaining')
  })

  it('shows a reported 5-hour window for Plus, including zero remaining', () => {
    data.accounts = { ...list, accounts: list.accounts.map(account =>
      account.id === 'dot' ? { ...account, plan: 'plus' } : account) }
    data.quotas = quota
    vi.stubGlobal('localStorage', { getItem: () => 'en-US', setItem: () => undefined })
    const html = renderToStaticMarkup(
      <I18nProvider><DotQuotaPanel accountId="dot" dotUrl="https://chatgpt.com/dots/example" /></I18nProvider>,
    )
    expect(html).toContain('Plus')
    expect(html).toContain('5 hours')
    expect(html).toContain('0% remaining')
  })

  it('recovers only live windows observed for the exact Dot account', () => {
    const observed: AccountQuota = {
      provider: 'chatgpt', account: 'DOT@example.test', plan: null, status: 'ok',
      windows: [
        { id: 'five_hour', durationMins: 300, usedPercent: 86, resetsAt: 101 },
        { id: 'seven_day', durationMins: 10080, usedPercent: 72, resetsAt: 200 },
      ],
      extras: {}, blocked: null, observedAt: 90, fetchedAt: 90, source: 'usage', refreshable: true, error: null,
    }
    expect(dotSubscription('dot', list, [], observed, 120)).toMatchObject({
      short: null, weekly: { usedPercent: 72 }, cached: true, observedAt: 90,
    })
    expect(dotSubscription('dot', list, [], { ...observed, account: 'other@example.test' }, 120)).toMatchObject({
      short: null, weekly: null, cached: false,
    })
    expect(dotSubscription('dot', list, [{ ...quota[1], observedAt: 95 }], observed, 120)).toMatchObject({
      weekly: { usedPercent: 30 }, cached: false,
    })
  })
})
