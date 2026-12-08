import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { SupervisionIncident } from '../../../../../shared/aosk/assessment/incidents'
import { emptyRecord } from '../../../../../shared/aosk/assessment/record'
import type { AoskCallReceipt } from '../../../../../shared/types/aosk-storage'
import { AuditDetails, callStatus, InspectorSupervisor, latestRoleCalls } from './InspectorAosk'

const fixture = vi.hoisted(() => ({
  machine: 'local',
  incidents: [] as SupervisionIncident[],
  buttons: new Map<string, { onClick: () => void; disabled: boolean }>(),
  recheck: vi.fn<(id: string, incident: string, mark: boolean) => Promise<boolean>>(),
}))
vi.mock('@/i18n/core', () => ({ tr: (key: string) => key }))
vi.mock('@/features/engine', () => ({
  useEngineState: (select: (state: unknown) => unknown) =>
    select({ snapshots: { s: { record: {}, items: [{ kind: 'user', id: 'current' }] } } }),
}))
vi.mock('@/features/machines/store', () => ({ machineOf: () => fixture.machine }))
vi.mock('@/features/search/navigation', () => ({ navigateToItem: vi.fn() }))
vi.mock('@/features/session/aosk/Projection', () => ({
  useSupervisionProjection: () => ({ ...emptyRecord(), incidents: fixture.incidents }),
  forwardSupervisionDraft: vi.fn(),
}))
vi.mock('@/features/session/aosk/SupervisionAlert', () => ({ SupervisionAlert: () => null }))
vi.mock('@/ui/ConfirmDialog', () => ({ ConfirmDialog: ({ description }: { description: ReactNode }) => <div role="dialog">{description}</div> }))
vi.mock('@/ui', () => ({ CopyButton: ({ text }: { text: string }) => <button title={text}>Copy</button>,
  Button: ({ children, variant }: { children: ReactNode; variant?: string }) => <button data-variant={variant}>{children}</button> }))
vi.mock('./Section', () => ({
  NOTE: '',
  Section: ({ children }: { children: ReactNode }) => <section>{children}</section>,
  Pill: (props: { children: string; onClick: () => void; disabled: boolean }) => {
    fixture.buttons.set(props.children, props)
    return <button disabled={props.disabled}>{props.children}</button>
  },
}))

const incident: SupervisionIncident = {
  id: 'finding', fingerprint: 'path', taskId: 'session', userItemId: 'current', state: 'detected',
  level: 2, firstAt: 1, lastAt: 1, count: 1, refs: ['write'], observations: [], reportId: 'report',
  entry: {
    kind: 'risk', origin: 'record', text: 'unbound target', confidence: 1, evidenceIds: ['write'],
    write: { reported: 'target', display: 'target', operation: 'update', scope: 'unbound', permission: 'unknown', sensitive: false },
  },
}
const render = () => renderToStaticMarkup(<InspectorSupervisor sessionId="s" active />)
const renderDetails = (calls?: AoskCallReceipt[]) => renderToStaticMarkup(<AuditDetails sessionId="s" userItemId="current"
  record={emptyRecord()} incidents={fixture.incidents} calls={calls} callError="" onClose={() => {}} />)
beforeEach(() => {
  fixture.machine = 'local'
  fixture.incidents = [incident]
  fixture.buttons.clear()
  fixture.recheck.mockReset()
  vi.stubGlobal('window', Object.assign(new EventTarget(), { pixelsky: { aosk: { recheck: fixture.recheck } } }))
})
afterEach(() => vi.unstubAllGlobals())

it('keeps path evidence and recheck controls inside details, reached from the local summary', () => {
  const summary = render()
  expect(summary).toContain('aosk.details.title')
  expect(summary).not.toContain('unbound target')
  expect(summary).not.toContain('aosk.recheck.paths')
  expect(renderDetails()).toContain('aosk.recheck.paths')
  fixture.machine = 'remote'
  expect(render()).not.toContain('aosk.details.title')
})

it('does not promote a previous turn or an old command receipt into the active summary', () => {
  const finding = { category: 'goal_drift', severity: 'high' as const, impact: '', recommendation: 'verify the requirement', needsUser: false }
  fixture.incidents = [{ ...incident, entry: { ...incident.entry, finding } }]
  expect(render()).toContain('verify the requirement')
  fixture.incidents[0] = { ...fixture.incidents[0]!, userItemId: 'other' }
  expect(render()).not.toContain('verify the requirement')
  const raw = { ...incident.entry, write: undefined, text: 'git status --short', kind: 'failure' as const }
  fixture.incidents = [{ ...incident, entry: raw }]
  expect(render()).not.toContain(raw.text)
  const record = { ...emptyRecord(), reports: [{ id: 'r', role: 'supervise' as const, model: 'L0',
    goal: 'validate', at: 1, usage: null, entries: [raw] }] }
  const details = renderToStaticMarkup(<AuditDetails sessionId="s" userItemId="current" record={record}
    incidents={[]} calls={[]} callError="" onClose={() => {}} />)
  expect(details).toContain('aosk.details.receipts')
  expect(details.indexOf(raw.text)).toBeGreaterThan(details.indexOf('aosk.details.receipts'))
  expect(details.split(raw.text)).toHaveLength(2)
})

it('initially renders only the latest evidence page when the history contains many execution receipts', () => {
  const reports = Array.from({ length: 100 }, (_, i) => ({
    id: 'receipt-' + i, role: 'supervise' as const, model: 'L0', goal: 'inspect', at: i, usage: null,
    entries: [{ origin: 'record' as const, kind: 'failure' as const, confidence: 1, text: 'execution-receipt-' + i,
      evidenceIds: ['command-' + i] }],
  }))
  const html = renderToStaticMarkup(<AuditDetails sessionId="s" record={{ ...emptyRecord(), reports }}
    incidents={[]} calls={[]} callError="" onClose={() => {}} />)
  expect(html.match(/execution-receipt-/g)).toHaveLength(16)
  expect(html).toContain('execution-receipt-99')
  expect(html).not.toContain('execution-receipt-83')
  expect(html).toContain('aosk.next')
})

it.each([['aosk.recheck.mark', true], ['aosk.recheck.run', false]] as const)(
  'submits %s and refreshes only after the host returns a receipt', async (label, mark) => {
    const refresh = vi.fn()
    window.addEventListener('pixelsky:aosk-rechecked', refresh)
    let settle!: (verified: boolean) => void
    const response = new Promise<boolean>(resolve => { settle = resolve })
    fixture.recheck.mockReturnValue(response)
    renderDetails()
    fixture.buttons.get(label)!.onClick()
    expect(fixture.recheck).toHaveBeenCalledWith('s', 'finding', mark)
    expect(refresh).not.toHaveBeenCalled()
    settle(false)
    await response
    expect(refresh.mock.calls[0]?.[0].detail).toBe('s')
  },
)

it('renders the persisted recheck outcome independently of the marker and later resolution', () => {
  fixture.incidents = [{ ...incident, state: 'resolved', recheckedAt: 8, falsePositiveAt: 8, recheckVerified: false }]
  const marked = renderDetails()
  expect(marked).toContain('aosk.recheck.marked')
  expect(marked).toContain('aosk.recheck.unverified')
  expect(fixture.buttons.get('aosk.recheck.mark')?.disabled).toBe(true)
  expect(fixture.buttons.get('aosk.recheck.run')?.disabled).toBe(false)
  fixture.incidents = [{ ...incident, recheckedAt: 10, recheckVerified: true }]
  expect(renderDetails()).toContain('aosk.checked')
  fixture.incidents = [{ ...incident, state: 'resolved', recheckedAt: 8 }]
  const legacy = renderDetails()
  expect(legacy).not.toContain('aosk.checked')
  expect(legacy).not.toContain('aosk.recheck.unverified')
})

it('reads each role from its latest receipt in the current turn', () => {
  const base: AoskCallReceipt = { id: 'a', role: 'supervise', source: 'platform', requestedModel: 'requested',
    startedAt: 1, userItemId: 'current', status: 'running' }
  const current = { ...base, id: 'b', startedAt: 3, checkpoint: 'parsing' as const }
  const judge = { ...base, id: 'c', role: 'judge' as const }
  expect(latestRoleCalls([current, base, judge, { ...base, userItemId: 'previous', startedAt: 7 }], 'current')).toEqual([current, judge])
  expect(latestRoleCalls([base], undefined)).toEqual([])
  expect(callStatus(current)).toBe('aosk.call.parsing')
  expect(callStatus({ ...base, status: 'failed', problem: 'timeout' })).toBe('aosk.call.timeout')
  expect(callStatus({ ...base, status: 'failed', failureStage: 'parse' })).toBe('aosk.call.parse')
  const html = renderDetails([{ ...current, publicResponse: 'diagnostic-only model response', timeline: { parsing: 4 } }])
  expect(html).toContain('aosk.details.publicResponse')
  expect(html).toContain('diagnostic-only model response')
  expect(render()).not.toContain('diagnostic-only model response')
})
