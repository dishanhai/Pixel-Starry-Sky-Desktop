import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EngineHost } from '@pixelsky/engine'
import { expect, it, vi } from 'vitest'
import type { AoskModelRequest } from '../../../shared/types/ai'
import { assessTask } from '../ai/aosk'
import { ModelSupervision } from './model-supervision'
import { AoskStore } from './store'

it('replays two critical failures through the real host, persisted transcript and call ledger without contacting a provider', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pixelsky-aosk-alert-replay-'))
  const dataDir = join(root, 'data')
  const open = () => new EngineHost({ dataDir, adapters: {}, emit: () => {} })
  let host = open()
  try {
    const id = host.createSession({ projectId: host.addProject(root).id, engine: 'codex' }).id
    const scope = { kind: 'user' as const, id: 'user', text: 'Verify build and deployment', createdAt: 1 }
    host.putItem(id, scope)
    const evidence = ['build', 'deploy'].map(name => ({ id: name, kind: 'checkFailed' as const, text: name + ' failed with exit code 1' }))
    for (const row of evidence) host.putItem(id, { kind: 'command', id: row.id, cwd: root, command: row.id,
      description: null, output: row.text, status: 'failed', exitCode: 1 })
    const platform = vi.fn(async () => Response.json({ content: [{ type: 'text', text: JSON.stringify({
      entries: evidence.map(row => ({ kind: 'failure', confidence: 1, evidenceIds: [row.id],
        text: row.id + ' cannot finish until the missing prerequisite is restored.',
        observation: { id: row.id, excerpt: row.text },
        assessment: { title: row.id + ' blocked', severity: 'critical', category: 'quality', relevance: 'in_scope',
          needsUser: false, needsCorrection: true, status: 'observed', nextAction: 'Restore the missing prerequisite.' },
        finding: { category: 'quality', severity: 'critical', needsUser: false,
          impact: 'Release cannot finish.', recommendation: 'Restore the missing prerequisite.' } })),
    }) }] }))
    const store = new AoskStore(join(dataDir, 'sessions'))
    const model = new ModelSupervision(store, key => host.openSession(key).snapshot,
      (req, signal, checkpoint) => assessTask({ platform, engine: vi.fn(), fetch: vi.fn(), provider: vi.fn() },
        req, signal!, checkpoint), (key, item) => host.publishSupervision(key, item))
    const req: AoskModelRequest = { role: 'supervise', source: 'platform', requestId: 'first',
      goal: scope.text, language: 'en', model: 'requested-alias', groups: ['fake-http'], providerId: null, evidence }
    expect(await model.run(id, req)).toMatchObject({ ok: true, callId: 'first', requestedModel: 'requested-alias', reportedModel: null })
    const cards = () => host.openSession(id).snapshot.items.filter(i => i.kind === 'aosk')
    expect(cards().map(i => [i.level, i.evidenceIds, i.model])).toEqual([[3, ['build'], undefined], [3, ['deploy'], undefined]])
    const ids = cards().map(i => i.id)
    expect(await store.calls(id)).toMatchObject([{ delivery: 'published', requestedModel: 'requested-alias', reportedModel: null, messageIds: ids }])
    await host.shutdown()
    host = open()
    expect(cards().map(i => i.id)).toEqual(ids)
    await model.run(id, { ...req, requestId: 'replay' })
    expect(cards().map(i => i.id)).toEqual(ids)
    expect((await store.calls(id)).find(c => c.id === 'replay')?.delivery).toBe('already_published')
    expect(platform).toHaveBeenCalledTimes(2)
  } finally {
    await host.shutdown()
    await rm(root, { recursive: true, force: true })
  }
})
