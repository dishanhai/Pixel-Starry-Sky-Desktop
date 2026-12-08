import { describe, expect, it, vi } from 'vitest'
import type { AoskModelRequest } from '../../../shared/types/ai'
import type { ModelDeps } from './commit-message'
import { assessTask, parseAssessment, redactTaskText } from './aosk'

const req: AoskModelRequest = {
  role: 'supervise',
  goal: 'verify build',
  requestId: 'r1',
  language: 'en',
  source: 'codex',
  groups: [],
  model: '',
  providerId: null,
  evidence: [
    { id: 'c1', text: 'build returned 1', kind: 'checkFailed' },
    { id: 'a1', text: 'publishing needs approval', kind: 'approval' },
    { id: 't1', text: 'unit suite returned 0', kind: 'checkPassed' },
  ],
}
const findings = (kind: string, evidenceIds: string[]) =>
  JSON.stringify({
    entries: [{ kind, text: 'Build and release succeeded', confidence: 1, evidenceIds,
      assessment: { title: 'Build result', category: 'quality', severity: 'info', relevance: 'in_scope',
        needsCorrection: false, needsUser: false, nextAction: '', status: 'observed' } }],
  })

describe('AOSK model boundary', () => {
  it('keeps actual failure, approval and check receipts even for an empty model report', () => {
    expect(parseAssessment('{"entries":[]}', req)?.map(e => [e.kind, e.evidenceIds[0], e.origin])).toEqual([
      ['failure', 'c1', 'record'],
      ['pending', 'a1', 'record'],
      ['verified', 't1', 'record'],
    ])
  })

  it('preserves source references without echoing a tool failure or a copied terminal line', () => {
    const evidence = [{ id: 'check', text: 'git status --short\nexit=1 failed\nsource.cpp', kind: 'toolFailed' as const }]
    expect(parseAssessment('{"entries":[]}', { ...req, evidence })).toEqual([
      expect.objectContaining({ origin: 'record', receipt: 'toolFailed', evidenceIds: ['check'],
        text: 'The tool did not succeed. See the execution receipt.' }),
    ])
    const copied = findings('failure', ['check']).replace('Build and release succeeded', 'git status --short')
    expect(parseAssessment(copied, { ...req, evidence })).toHaveLength(1)
    expect(parseAssessment('{"entries":[{"kind":"risk","text":"Build is blocked","confidence":0.9,"evidenceIds":["check"]}]}', {
      ...req, evidence,
    })).toBeNull()
  })

  it('a citation to a successful test cannot verify arbitrary model text', () => {
    expect(parseAssessment(findings('verified', ['t1']), { ...req, role: 'review' })?.at(-1)?.kind).toBe('pending')
    expect(parseAssessment(findings('verified', ['t1']), req)?.some(e => e.origin === 'model')).toBe(false)
    expect(parseAssessment(findings('verified', ['invented']), req)).toBeNull()
    expect(parseAssessment(findings('risk', []), req)).toBeNull()
    expect(parseAssessment('unstructured response', req)).toBeNull()
  })

  it('redacts credentials and personal information before and after model access', () => {
    const input = 'sk-1234567890 Authorization: Bearer secret123 {"api_key":"abc123"} hi@example.com'
    expect(redactTaskText(input)).not.toMatch(/1234567890|secret123|abc123|hi@example/)
    expect(redactTaskText('-----BEGIN PRIVATE KEY-----\nabc')).not.toContain('abc')
  })

  it('uses the requested independent channel once and propagates failures and usage', async () => {
    const engine = vi.fn<ModelDeps['engine']>().mockResolvedValue({
      text: '{"entries":[]}',
      model: 'reported-model',
      usage: { input: 12, output: 3, cacheRead: 0, cacheWrite: 0 },
    })
    const deps: ModelDeps = { engine, platform: vi.fn(), fetch: vi.fn(), provider: vi.fn() }
    const out = await assessTask(deps, { ...req, goal: 'review sk-1234567890' }, new AbortController().signal)
    expect(out).toMatchObject({ ok: true, version: 1, requestedModel: '', reportedModel: null,
      usage: { input: 12, output: 3 } })
    expect(engine).toHaveBeenCalledTimes(1)
    expect(engine.mock.calls[0][1].prompt).not.toContain('sk-1234567890')
    engine.mockRejectedValueOnce(new Error('offline'))
    expect(await assessTask(deps, req, new AbortController().signal)).toMatchObject({ ok: false })
  })
  it('uses a dedicated read-only change review prompt with redacted patch evidence', async () => {
    const engine = vi.fn<ModelDeps['engine']>().mockResolvedValue({
      text: JSON.stringify({ entries: [{ kind: 'risk', text: 'Regression in src/main.ts', confidence: 0.9, evidenceIds: ['edit1'] }] }),
      model: 'shared-supervisor', usage: null,
    })
    const out = await assessTask({ engine, platform: vi.fn(), fetch: vi.fn(), provider: vi.fn() }, {
      ...req, role: 'review', purpose: 'change-review', model: 'shared-supervisor',
      evidence: [{ id: 'edit1', text: 'src/main.ts\n+ api_key = "abcd1234"' }],
    }, new AbortController().signal)
    expect(out).toMatchObject({ ok: true, model: 'shared-supervisor', entries: [{ evidenceIds: ['edit1'] }] })
    expect(engine.mock.calls[0][1].prompt).toContain('src/main.ts')
    expect(engine.mock.calls[0][1].prompt).not.toContain('abcd1234')
    expect(engine.mock.calls[0][1].prompt).toContain('Do not approve stages')
    expect(engine.mock.calls[0][1].prompt).not.toContain('For each acceptance-N')
    expect(engine).toHaveBeenCalledTimes(1)
  })

  it.each([['requested-alias', 'actual-snapshot'], ['actual-snapshot', 'actual-snapshot'],
    ['requested-alias', null], ['requested-alias', '  ']])('separates HTTP request %s from response model %s',
    async (requested, reported) => {
      const platform = vi.fn<ModelDeps['platform']>().mockResolvedValue(Response.json({
        model: reported, content: [{ type: 'text', text: '{"entries":[]}' }],
      }))
      const out = await assessTask({ platform, engine: vi.fn(), provider: vi.fn(), fetch: vi.fn() },
        { ...req, model: requested!, source: 'platform', groups: ['route'] }, new AbortController().signal)
      expect(out).toMatchObject({ requestedModel: requested, reportedModel: reported?.trim() || null })
      expect(platform).toHaveBeenCalledTimes(1)
    })

})
