import { emptySnapshot, type Item, type SessionRecord } from '@pixelsky/protocol'
import { expect, it, vi } from 'vitest'
import type { AoskCallReceipt } from '../../../shared/types/aosk-storage'
import { DEFAULT_SUPERVISION_POLICY } from '../../../shared/types/aosk-storage'
import { ModelSupervision } from './model-supervision'
import { parseAssessment } from '../ai/aosk'
import type { AoskModelRequest } from '../../../shared/types/ai'

it('publishes every distinct observed high and critical incident, without replay or a role-wide 45s suppression', async () => {
  const user: Item = { kind: 'user', id: 'u', text: 'Check all build targets', createdAt: 1 }
  const failures = ['one', 'two', 'three', 'four'].map((id): Item => ({ kind: 'command', id, command: id,
    cwd: '/project', status: 'failed', description: null, output: `missing required ${id} artifact`, exitCode: 1 }))
  const req: AoskModelRequest = { requestId: 'request', source: 'codex', model: 'selected', groups: [], providerId: null,
    role: 'supervise', language: 'en', goal: user.text, evidence: failures.map(i => ({
      id: i.id, kind: 'checkFailed', text: `missing required ${i.id} artifact`,
    })) }
  const record = { id: 'local' } as SessionRecord
  let current = emptySnapshot(record, [user, ...failures])
  const saveCall = vi.fn<(id: string, row: AoskCallReceipt) => Promise<void>>().mockResolvedValue(undefined)
  const finding = (id: string, severity: 'high' | 'critical') => ({
    kind: 'failure', text: `Target ${id} cannot ship without its required artifact.`, confidence: 1, evidenceIds: [id],
    observation: { id, excerpt: `missing required ${id} artifact` },
    finding: { category: 'quality', severity, impact: 'The deliverable is incomplete', recommendation: 'Build it again', needsUser: false },
    assessment: { title: 'Incomplete target', category: 'quality', severity, relevance: 'in_scope', needsUser: false,
      needsCorrection: true, nextAction: 'Rebuild the missing artifact for this target.', status: 'action_required' },
  })
  let entries = [finding('one', 'critical'), finding('two', 'critical'), finding('three', 'high')]
  const model = new ModelSupervision({ calls: async () => [], callLedger: async () => ({ knownTokens: 0, unconfirmed: 0 }),
    saveCall, policy: async () => DEFAULT_SUPERVISION_POLICY }, () => current, async r => ({
    ok: true, version: 1, model: 'selected', reportedModel: null, groupId: null, usage: null, chargeable: false,
    entries: parseAssessment(JSON.stringify({ entries }), r)!,
  }), async (_id, item) => { current = emptySnapshot(record, [...current.items, item]); return true })
  const notes = () => current.items.filter(item => item.kind === 'aosk')
  await model.run('local', req)
  expect(notes().map(n => [n.level, n.evidenceIds])).toEqual([[3, ['one']], [3, ['two']], [2, ['three']]])
  expect(saveCall.mock.calls.at(-1)?.[1]).toMatchObject({ delivery: 'published', messageIds: notes().map(n => n.id) })
  entries = [finding('two', 'critical'), finding('three', 'high'), finding('four', 'high')]
  await model.run('local', { ...req, requestId: 'again' })
  expect(notes().map(n => n.evidenceIds)).toEqual([['one'], ['two'], ['three'], ['four']])
  expect(notes().every(n => n.model === undefined)).toBe(true)
  entries.reverse()
  await model.run('local', { ...req, requestId: 'replay' })
  expect(notes()).toHaveLength(4)
  expect(saveCall.mock.calls.at(-1)?.[1].delivery).toBe('already_published')
})

it('keeps the model receipt when a newer native success supersedes the cited failure during the call', async () => {
  const task = { kind: 'user', id: 'u', text: 'Verify the required check', createdAt: 1 } satisfies Item
  const failed = { kind: 'command', id: 'failed', command: 'node check.cjs', cwd: '/project', status: 'failed',
    exitCode: 1, description: null, output: '' } satisfies Item
  const record = { id: 'local' } as SessionRecord
  let current = emptySnapshot(record, [task, failed])
  const saveCall = vi.fn<(session: string, receipt: AoskCallReceipt) => Promise<void>>().mockResolvedValue(undefined)
  const publish = vi.fn().mockResolvedValue(true)
  const model = new ModelSupervision({ calls: async () => [], callLedger: async () => ({ knownTokens: 0, unconfirmed: 0 }), saveCall,
    policy: async () => DEFAULT_SUPERVISION_POLICY }, () => current,
  async () => {
    current = emptySnapshot(record, [task, failed, { ...failed, id: 'successful', status: 'completed', exitCode: 0 }])
    return { ok: true, version: 1, model: 'test-model', usage: null, groupId: null, chargeable: false,
      entries: [{ kind: 'risk', origin: 'model', confidence: 1, text: 'The required check failed; acceptance is open.',
        finding: { category: 'quality', severity: 'high', impact: '', recommendation: '', needsUser: false }, evidenceIds: ['failed'], observationId: 'failed' }] }
  }, publish)
  await model.run('local', { requestId: 'review', source: 'codex', model: '', groups: [], providerId: null, role: 'supervise',
    language: 'en', goal: task.text, evidence: [{ id: failed.id, kind: 'checkFailed', text: 'exit=1' }] })
  expect(publish).not.toHaveBeenCalled()
  expect(saveCall).toHaveBeenLastCalledWith('local', expect.objectContaining({ status: 'succeeded', delivery: 'scope_changed' }))
})

it('does not publish checklists or old-turn evidence; publishes an observed fault once even when paraphrased', async () => {
  const old = { kind: 'command', id: 'old', command: 'old-check', cwd: '/project', status: 'failed',
    exitCode: 1, description: null, output: '' } satisfies Item
  const task = { kind: 'user', id: 'u', text: 'Verify release', createdAt: 1 } satisfies Item
  const probe = { ...old, id: 'probe', command: 'new-check' } satisfies Item
  const record = { id: 'local' } as SessionRecord
  let current = emptySnapshot(record, [old, task, probe])
  const saveCall = vi.fn<(session: string, receipt: AoskCallReceipt) => Promise<void>>().mockResolvedValue(undefined)
  const notes = () => current.items.filter(item => item.kind === 'aosk')
  let observationId: string | undefined
  let description = 'Release check found missing input.'
  const model = new ModelSupervision({ calls: async () => [], callLedger: async () => ({ knownTokens: 0, unconfirmed: 0 }), saveCall,
    policy: async () => DEFAULT_SUPERVISION_POLICY }, () => current, async () => ({
    ok: true, version: 1, model: 'test-model', usage: null, groupId: null, chargeable: false,
    entries: [{ kind: 'risk', origin: 'model', confidence: 1, text: description,
      finding: { category: 'quality', severity: 'high', impact: '', recommendation: '', needsUser: false },
      evidenceIds: [observationId ?? 'probe'], observationId }],
  }), async (_id, item) => {
    current = emptySnapshot(record, [...current.items, item])
    return true
  })
  const run = (requestId: string) => model.run('local', { requestId, source: 'codex', model: '', groups: [], providerId: null,
    role: 'supervise', language: 'en', goal: task.text,
    evidence: [old, probe].map(item => ({ id: item.id, kind: 'checkFailed', text: 'exit=1' })) })
  expect(await run('checklist')).toMatchObject({ entries: [] })
  observationId = 'old'
  expect(await run('old-turn')).toMatchObject({ entries: [] })
  expect(notes()).toHaveLength(0)
  observationId = 'probe'
  await run('actual')
  expect(notes()).toHaveLength(1)
  description = 'The mandatory release input is absent.'
  await run('paraphrase')
  expect(notes()).toHaveLength(1)
  expect(saveCall).toHaveBeenLastCalledWith('local', expect.objectContaining({ delivery: 'already_published' }))
  current = emptySnapshot(record, [...current.items, { ...probe, id: 'passed', status: 'completed', exitCode: 0 }])
  expect(await run('already-resolved')).toMatchObject({ entries: [] })
  expect(notes()).toHaveLength(1)
})
